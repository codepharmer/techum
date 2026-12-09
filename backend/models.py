"""The API accepts a bounded, explicit schema rather than arbitrary JSON blobs."""
from typing import Literal
from typing import get_args

from pydantic import BaseModel, ConfigDict, Field, field_validator

NeedId = Literal['shul', 'eruv', 'mikvah', 'grocery', 'food', 'school', 'bakery',
                 'park', 'pharmacy', 'bus', 'train', 'library', 'urgent']
CATEGORY_OVERRIDES = {"cat:" + cat for cat in get_args(NeedId) if cat != "eruv"}


class Model(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Need(Model):
    id: NeedId
    min: int = Field(ge=0, le=30)


class Selection(Model):
    kind: Literal['home', 'place']
    id: str = Field(min_length=1, max_length=80)


class Search(Model):
    town: str = Field(min_length=1, max_length=80)
    mode: Literal['home', 'stay'] = 'home'
    pace: Literal['me', 'kids', 'elders'] = 'kids'
    needs: list[Need] = Field(default_factory=list, max_length=13)
    counted: dict[str, bool] = Field(default_factory=dict, max_length=5000)
    selection: Selection | None = None

    @field_validator('counted')
    @classmethod
    def bounded_ids(cls, value):
        if any(len(key) > 80 for key in value):
            raise ValueError('Place IDs must be at most 80 characters')
        return value

    @field_validator('needs')
    @classmethod
    def unique_needs(cls, value):
        if len({n.id for n in value}) != len(value):
            raise ValueError('Needs must be unique')
        return value


class SavedState(Model):
    search: Search
    saved: list[str] = Field(default_factory=list, max_length=100)
    version: int = Field(ge=0)

    @field_validator('saved')
    @classmethod
    def bounded_keys(cls, value):
        if any(len(key) > 100 for key in value):
            raise ValueError('Saved IDs must be at most 100 characters')
        return list(dict.fromkeys(value))


class Report(Model):
    town: str = Field(min_length=1, max_length=80)
    cat: NeedId
    name: str = Field(min_length=2, max_length=200)
    address: str = Field(min_length=5, max_length=300)
    notes: str = Field(default='', max_length=1000)


class AnalysisRequest(Model):
    version: str = Field(pattern=r'^[a-f0-9]{12}$')
    groups: dict[NeedId, list[str]] = Field(max_length=13)

    @field_validator('groups')
    @classmethod
    def bounded_groups(cls, value):
        if any(len(ids) > 20_000 or any(len(i) > 80 for i in ids) for ids in value.values()):
            raise ValueError('Too many or invalid place IDs')
        return value
