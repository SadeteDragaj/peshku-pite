"""Central tenant isolation for the ORM (the equivalent of EF Core global query filters).

* ``TenantScoped`` – mixin for every tenant-owned model (adds ``tenant_id`` → ``tenants.id``).
* ``do_orm_execute`` hook – adds ``tenant_id = <current>`` to every ORM SELECT / UPDATE /
  DELETE touching a tenant model, including relationship loads; raises
  ``TenantContextMissing`` when a tenant model is queried with no tenant in context.
* ``before_flush`` hook – fills ``tenant_id`` on new rows from the context and rejects any
  insert / update / delete of another tenant's row.

The tenant comes from the request context (``app.core.tenant``). A session can also be bound
explicitly with ``session.info["tenant"] = TenantContext(...)`` (scripts, jobs, tests); the
request context wins when both are set.

Raw ``text()`` SQL is not covered: don't use it on tenant tables.
"""

from __future__ import annotations

from sqlalchemy import ForeignKey, ForeignKeyConstraint, String, UniqueConstraint, event
from sqlalchemy.orm import (
    Mapped,
    ORMExecuteState,
    Session,
    declared_attr,
    mapped_column,
    with_loader_criteria,
)
from sqlalchemy.orm.attributes import get_history

from app.core.tenant import (
    TenantContext,
    TenantContextMissing,
    TenantViolation,
    current_tenant,
    in_system_scope,
)


class TenantScoped:
    """Rows owned by one tenant.

    A model may set ``__tenant_optional__ = True`` (users: platform super-admins belong to no
    tenant). Such rows may only be written with ``tenant_id = NULL`` inside ``system_scope()``,
    and the filter never shows them to a tenant.
    """

    __tenant_optional__ = False

    @declared_attr
    def tenant_id(cls) -> Mapped[str]:  # noqa: N805
        return mapped_column(
            String(36), ForeignKey("tenants.id"), nullable=cls.__tenant_optional__, index=True
        )


def _context(session: Session) -> TenantContext | None:
    return current_tenant() or session.info.get("tenant")


def _is_tenant_class(cls) -> bool:
    return isinstance(cls, type) and issubclass(cls, TenantScoped)


@event.listens_for(Session, "do_orm_execute")
def _filter_by_tenant(state: ORMExecuteState) -> None:
    if in_system_scope() or state.is_column_load:
        return
    if not (state.is_select or state.is_update or state.is_delete):
        return
    ctx = _context(state.session)
    if ctx is None:
        if any(_is_tenant_class(m.class_) for m in state.all_mappers):
            raise TenantContextMissing(
                f"Query on {[m.class_.__name__ for m in state.all_mappers]} without a tenant in context"
            )
        return
    tid = ctx.tenant_id
    state.statement = state.statement.options(
        with_loader_criteria(TenantScoped, lambda cls: cls.tenant_id == tid, include_aliases=True)
    )


@event.listens_for(Session, "before_flush")
def _guard_writes(session: Session, flush_context, instances) -> None:
    system = in_system_scope()
    ctx = _context(session)

    for obj in session.new:
        if not isinstance(obj, TenantScoped):
            continue
        if obj.tenant_id is None:
            if ctx is not None:
                obj.tenant_id = ctx.tenant_id
            elif not (system and obj.__tenant_optional__):
                raise TenantContextMissing(f"Insert of {type(obj).__name__} without a tenant in context")
        elif not system and (ctx is None or obj.tenant_id != ctx.tenant_id):
            raise TenantViolation(f"Insert of {type(obj).__name__} into another tenant")

    if system:
        return  # deliberate, audited bypass (see app.core.tenant.system_scope)
    for obj in list(session.dirty) + list(session.deleted):
        if not isinstance(obj, TenantScoped):
            continue
        if ctx is None:
            raise TenantContextMissing(f"Write to {type(obj).__name__} without a tenant in context")
        hist = get_history(obj, "tenant_id")
        original = hist.deleted[0] if hist.deleted else obj.tenant_id
        if original != ctx.tenant_id or obj.tenant_id != ctx.tenant_id:
            raise TenantViolation(f"Write to another tenant's {type(obj).__name__}")


# ---------------------------------------------------------------------------
# Database-level guarantee: rows can only reference rows of the same tenant
# ---------------------------------------------------------------------------
def tenant_table_args(table: str, *extra, refs: dict[str, str] | None = None, referenced: bool = False) -> tuple:
    """``__table_args__`` for a tenant table.

    * ``referenced`` – other tenant tables point here: adds UNIQUE (tenant_id, id).
    * ``refs`` – {column: target table}: composite FK (tenant_id, column) → target
      (tenant_id, id), so a row can never point at another tenant's row, whatever the
      application code does. Declare those columns *without* ForeignKey().
    """
    args: list = []
    if referenced:
        args.append(UniqueConstraint("tenant_id", "id", name=f"uq_{table}_tenant_id"))
    for column, target in (refs or {}).items():
        args.append(
            ForeignKeyConstraint(
                ["tenant_id", column],
                [f"{target}.tenant_id", f"{target}.id"],
                name=f"fk_{table}_{column}_tenant",
            )
        )
    return (*args, *extra)
