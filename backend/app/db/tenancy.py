"""Central tenant isolation for the ORM.

* ``TenantScoped`` – mixin for every restaurant-owned model (adds ``restaurant_id``).
* ``BranchScoped`` – mixin for models that also belong to one branch (adds ``branch_id``).
* ``do_orm_execute`` hook – adds ``restaurant_id = <current>`` to every ORM SELECT /
  UPDATE / DELETE touching a tenant model, including relationship loads; raises
  ``TenantContextMissing`` when a tenant model is queried with no restaurant in context.
* Members limited to some branches only see (and write) those branches' rows:
  ``TenantContext.branch_ids`` filters every ``BranchScoped`` model, and
  ``allowed_branch_ids`` filters the branches themselves.
* ``before_flush`` hook – fills ``restaurant_id`` / ``branch_id`` on new rows from the
  context and rejects any insert / update / delete of another restaurant's row.

The restaurant comes from the request context (``app.core.tenant``). A session can also be
bound explicitly with ``session.info["tenant"] = TenantContext(...)`` (scripts, jobs, tests);
the request context wins when both are set.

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
    """Rows owned by one restaurant."""

    @declared_attr
    def restaurant_id(cls) -> Mapped[str]:  # noqa: N805
        return mapped_column(String(36), ForeignKey("restaurants.id"), nullable=False, index=True)


class BranchScoped:
    """Rows that also belong to one branch of the restaurant."""

    @declared_attr
    def branch_id(cls) -> Mapped[str]:  # noqa: N805
        # FK is the composite (restaurant_id, branch_id) one: tenant_table_args(branch=True)
        return mapped_column(String(36), nullable=False, index=True)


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
                f"Query on {[m.class_.__name__ for m in state.all_mappers]} without a restaurant in context"
            )
        return
    rid = ctx.restaurant_id
    options = [with_loader_criteria(TenantScoped, lambda cls: cls.restaurant_id == rid, include_aliases=True)]
    # Members limited to some branches (or a request narrowed with the branch switcher)
    if ctx.branch_ids:
        bids = ctx.branch_ids
        options.append(
            with_loader_criteria(BranchScoped, lambda cls: cls.branch_id.in_(bids), include_aliases=True)
        )
    if ctx.allowed_branch_ids:
        allowed = ctx.allowed_branch_ids
        from app.models.tenant import Branch  # the model module imports this one

        options.append(with_loader_criteria(Branch, lambda cls: cls.id.in_(allowed), include_aliases=True))
    state.statement = state.statement.options(*options)


@event.listens_for(Session, "before_flush")
def _guard_writes(session: Session, flush_context, instances) -> None:
    system = in_system_scope()
    ctx = _context(session)

    for obj in session.new:
        if not isinstance(obj, TenantScoped):
            continue
        if obj.restaurant_id is None:
            if ctx is None:
                raise TenantContextMissing(f"Insert of {type(obj).__name__} without a restaurant in context")
            obj.restaurant_id = ctx.restaurant_id
        elif not system and (ctx is None or obj.restaurant_id != ctx.restaurant_id):
            raise TenantViolation(f"Insert of {type(obj).__name__} into another restaurant")
        if isinstance(obj, BranchScoped):
            if obj.branch_id is None:
                if ctx is None or ctx.default_branch_id is None:
                    raise TenantContextMissing(f"{type(obj).__name__} needs a branch")
                obj.branch_id = ctx.default_branch_id
            elif not system and ctx is not None and ctx.branch_ids and obj.branch_id not in ctx.branch_ids:
                raise TenantViolation(f"Insert of {type(obj).__name__} into a branch outside this request")

    if system:
        return  # deliberate, audited bypass (see app.core.tenant.system_scope)
    for obj in list(session.dirty) + list(session.deleted):
        if not isinstance(obj, TenantScoped):
            continue
        if ctx is None:
            raise TenantContextMissing(f"Write to {type(obj).__name__} without a restaurant in context")
        hist = get_history(obj, "restaurant_id")
        original = hist.deleted[0] if hist.deleted else obj.restaurant_id
        if original != ctx.restaurant_id or obj.restaurant_id != ctx.restaurant_id:
            raise TenantViolation(f"Write to another restaurant's {type(obj).__name__}")
        if ctx.branch_ids and isinstance(obj, BranchScoped):
            bhist = get_history(obj, "branch_id")
            for branch in {bhist.deleted[0] if bhist.deleted else obj.branch_id, obj.branch_id}:
                if branch not in ctx.branch_ids:
                    raise TenantViolation(f"Write to {type(obj).__name__} of a branch outside this request")


# ---------------------------------------------------------------------------
# Database-level guarantee: rows can only reference rows of the same restaurant
# ---------------------------------------------------------------------------
def tenant_table_args(
    table: str, *extra, refs: dict[str, str] | None = None, branch: bool = False, referenced: bool = False
) -> tuple:
    """``__table_args__`` for a tenant table.

    * ``referenced`` – other tenant tables point here: adds UNIQUE (restaurant_id, id).
    * ``refs`` – {column: target table}: composite FK (restaurant_id, column) →
      target (restaurant_id, id), so a row can never point at another restaurant's row,
      whatever the application code does. Declare those columns *without* ForeignKey().
    * ``branch`` – same for ``branch_id`` → branches.
    """
    refs = dict(refs or {})
    if branch:
        refs["branch_id"] = "branches"
    args: list = []
    if referenced:
        args.append(UniqueConstraint("restaurant_id", "id", name=f"uq_{table}_tenant_id"))
    for column, target in refs.items():
        args.append(
            ForeignKeyConstraint(
                ["restaurant_id", column],
                [f"{target}.restaurant_id", f"{target}.id"],
                name=f"fk_{table}_{column}_tenant",
            )
        )
    return (*args, *extra)
