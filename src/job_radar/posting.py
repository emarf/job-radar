import hashlib
import re
from dataclasses import dataclass
from datetime import datetime
from html import unescape


@dataclass(frozen=True)
class Posting:
    ats_job_id: str
    title: str
    location: str
    remote: bool | None
    department: str | None
    url: str
    description_text: str
    salary_text: str | None
    published_at: datetime | None


def html_to_text(html: str | None) -> str:
    if html is None:
        return ""
    text = re.sub(r"<[^>]+>", " ", html)
    text = unescape(text)
    return " ".join(text.split())


def content_hash(p: Posting) -> str:
    data = "\n".join([p.title, p.location, p.description_text]).encode()
    return hashlib.sha256(data).hexdigest()
