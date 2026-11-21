from job_radar.posting import Posting, content_hash, html_to_text


def make_posting(**overrides):
    defaults = dict(
        ats_job_id="1",
        title="Frontend Engineer",
        location="Warsaw",
        remote=None,
        department=None,
        url="https://example.com/jobs/1",
        description_text="React and TypeScript",
        salary_text=None,
        published_at=None,
    )
    return Posting(**{**defaults, **overrides})


def test_html_to_text_strips_tags_and_entities():
    assert html_to_text("<p>React &amp; TS</p>") == "React & TS"


def test_html_to_text_none_is_empty():
    assert html_to_text(None) == ""


def test_hash_ignores_whitespace_only_changes():
    a = make_posting(description_text=html_to_text("<p>React\n\n   TS</p>"))
    b = make_posting(description_text=html_to_text("<p>React TS</p>"))
    assert content_hash(a) == content_hash(b)


def test_hash_changes_when_title_changes():
    a = make_posting(title="Frontend Engineer")
    b = make_posting(title="Backend Engineer")
    assert content_hash(a) != content_hash(b)
