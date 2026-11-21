import pytest

from job_radar.db import connect


@pytest.fixture
def conn():
    connection = connect()
    yield connection          # here the test runs
    connection.rollback()     # undo everything the test wrote
    connection.close()