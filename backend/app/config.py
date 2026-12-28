import json
from pathlib import Path

from pydantic import AliasChoices, Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[1]
OFFLINE_MODEL = "offline-deterministic-v2"
OFFICIAL_MODELS = (
    "DeepSeek-v4-pro-0813",
    "DeepSeek-v4.1-flash-1017",
    "GLM-5.3-flash",
    "GLM-5.3",
    "MiniMax-m3.1-flash",
    "MiniMax-m3",
    "Qwen3.8-flash",
    "Qwen3.8-max",
)


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR.parent / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
        populate_by_name=True,
    )

    app_llm_mode: str = "offline"
    openai_api_key: SecretStr = Field(
        default=SecretStr(""), validation_alias=AliasChoices("OPENAI_API_KEY", "LLM_API_KEY")
    )
    openai_base_url: str = Field(
        default="https://api.openai.com/v1",
        validation_alias=AliasChoices("OPENAI_BASE_URL", "LLM_BASE_URL"),
    )
    default_model: str = Field(
        default="Qwen3.8-flash", validation_alias=AliasChoices("DEFAULT_MODEL", "LLM_MODEL_FAST")
    )
    data_dir: Path = BACKEND_DIR.parent / "data"
    agent_backend: str = "offline_hybrid"
    agent_base_url: str = ""
    agent_api_key: SecretStr = SecretStr("")
    agent_model: str = "soopath-3b"
    agent_timeout_profile: str = "gpu"
    agent_plan_timeout_s: float = 0.0
    agent_synth_timeout_s: float = 0.0
    agent_turn_timeout_s: float = 0.0
    agent_synth_base_url: str = ""
    agent_synth_api_key: SecretStr = SecretStr("")
    agent_synth_model: str = ""
    agent_planner_lora_id: int = -1
    agent_embed_base_url: str = ""
    agent_embed_api_key: SecretStr = SecretStr("")
    agent_embed_model: str = "BAAI/bge-small-zh-v1.5"
    rag_index_dir: Path = BACKEND_DIR.parent / "data" / "rag"
    student_db_path: Path = BACKEND_DIR / "runtime" / "students.db"
    student_import_token: SecretStr = SecretStr("")
    cors_origins_raw: str = Field(default="http://localhost:3000,*", validation_alias="CORS_ORIGINS")

    @property
    def llm_mode(self) -> str:
        key = self.openai_api_key.get_secret_value().strip()
        if self.app_llm_mode.strip().casefold() in {"online", "live"} and key:
            if key != "REPLACE_WITH_YOUR_LOCAL_API_KEY":
                return "online"
        return "offline"

    @property
    def cors_origins(self) -> list[str]:
        raw = self.cors_origins_raw.strip()
        if raw.startswith("["):
            try:
                origins = json.loads(raw)
            except ValueError:
                return []
        else:
            origins = raw.split(",")
        return [item.strip() for item in origins if isinstance(item, str) and item.strip()]
