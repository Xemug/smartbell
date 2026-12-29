"""SINIIGA transfer requests (docs/domain-model.md §7.7). The buyer's and the seller's views are
separate models, so neither can carry a fact about the other that the other didn't agree to share.
"""

import datetime as dt
import uuid
from typing import Annotated, Self

from pydantic import (
    AfterValidator,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    StringConstraints,
    model_validator,
)

from smartbell.enums import AnimalKind, SiniigaTransferStatus
from smartbell.schemas.animals import AnimalCreate, AnimalCreated, normalize_siniiga

Note = Annotated[
    Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)] | None,
    BeforeValidator(lambda v: None if isinstance(v, str) and not v.strip() else v),
]


class _Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class TransferCreate(_Body):
    """The number, the sale, and the buyer's animal: a new one to register without its number, or
    the id of one already registered without it."""

    siniiga: Annotated[str, AfterValidator(normalize_siniiga)]
    sale_date: dt.date
    note: Note = None
    # The buyer's ranch, when it still has the name every ranch starts with.
    ranch_name: Annotated[
        str | None, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)
    ] = None
    animal: AnimalCreate | None = None
    animal_id: uuid.UUID | None = None

    @model_validator(mode="after")
    def _one_animal(self) -> Self:
        if (self.animal is None) == (self.animal_id is None):
            raise ValueError("send either animal or animal_id")
        if self.animal is not None and self.animal.siniiga is not None:
            raise ValueError("the animal is registered without a SINIIGA")
        return self


class TransferOut(BaseModel):
    """What the buyer sees: their own request. Nothing here may describe the seller."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    siniiga: str
    animal_id: uuid.UUID
    sale_date: dt.date
    note: str | None
    status: SiniigaTransferStatus


class TransferCreated(BaseModel):
    request: TransferOut
    animal: AnimalCreated | None  # The one registered with the request, if any.


class IncomingTransferOut(BaseModel):
    """What the seller's owner sees: the buyer's ranch name, sale date and note, and which of
    their own animals it is about. Nothing else about the buyer."""

    id: uuid.UUID
    ranch_name: str | None  # None: its ranch was never named ("Mi rancho").
    sale_date: dt.date
    note: str | None
    animal_id: uuid.UUID
    animal_control_id: str
    animal_kind: AnimalKind
    siniiga: str


class TransferConfirm(_Body):
    sale_date: dt.date | None = None  # The seller's correction; the buyer's date if left out.
