"""Static checks that deployment matches ADR-0006.

The data plane is a self-hosted PostgreSQL 15 with a persistent volume and no
database row-level security; audio lives on a local Docker volume.
"""

from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
DEPLOY = REPO_ROOT / "deploy" / "backend"


def read(name: str) -> str:
    return (DEPLOY / name).read_text()


class TestPostgresDeployment:
    def test_uses_postgres_15_image(self):
        assert "image: postgres:15" in read("docker-compose.yml")

    def test_persists_database_data_on_a_volume(self):
        compose = read("docker-compose.yml")
        assert "pgdata:/var/lib/postgresql/data" in compose
        assert "\n  pgdata:" in compose

    def test_is_self_hosted_postgres_not_supabase(self):
        compose = read("docker-compose.yml")
        assert "postgres:" in compose
        for name in ("docker-compose.yml", "docker-compose.local.yml", "docker-compose.prod.yml"):
            assert "supabase" not in read(name).lower()


class TestNoRowLevelSecurity:
    def test_schema_declares_no_row_level_security(self):
        schema = read("init.sql").lower()
        assert "row level security" not in schema
        assert "create policy" not in schema
        assert "enable row level security" not in schema

    def test_schema_has_no_supabase_auth_objects(self):
        schema = read("init.sql").lower()
        assert "auth.uid()" not in schema
        assert "supabase_admin" not in schema


class TestAudioStorage:
    def test_audio_is_stored_on_a_local_volume(self):
        compose = read("docker-compose.yml")
        assert "audio-data:/data/audio-recordings" in compose
        assert "\n  audio-data:" in compose

    def test_backend_points_storage_at_the_volume(self):
        assert "AUDIO_STORAGE_PATH: /data/audio-recordings" in read(
            "docker-compose.yml"
        )
