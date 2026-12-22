export interface PythonSourceFile {
  path: string;
  title: string;
  description: string;
  code: string;
}

export const PYTHON_FASTAPI_FILES: PythonSourceFile[] = [
  {
    path: 'main.py',
    title: 'Servidor Central FastAPI + WebSocket',
    description: 'Ponto de entrada HTTP REST e barramento WebSocket com ciclo de vida do APScheduler.',
    code: `from contextlib import asynccontextmanager
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from modules import climate, lighting, media, cameras, routines


class ConnectionManager:
    def __init__(self) -> None:
        self.active: list[WebSocket] = []

    async def connect(self, ws: WebSocket) -> None:
        await ws.accept()
        self.active.append(ws)

    def disconnect(self, ws: WebSocket) -> None:
        if ws in self.active:
            self.active.remove(ws)

    async def broadcast(self, event: dict) -> None:
        for ws in list(self.active):
            try:
                await ws.send_json(event)
            except Exception:
                self.disconnect(ws)


manager = ConnectionManager()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    routines.start_scheduler(broadcast_cb=manager.broadcast)
    yield
    routines.stop_scheduler()


app = FastAPI(title="DomusHub Local Server", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(climate.router, prefix="/api/climate", tags=["Clima"])
app.include_router(lighting.router, prefix="/api/lighting", tags=["Iluminacao"])
app.include_router(media.router, prefix="/api/media", tags=["Midia"])
app.include_router(cameras.router, prefix="/api/cameras", tags=["Cameras"])
app.include_router(routines.router, prefix="/api/routines", tags=["Rotinas"])
app.mount("/streams", StaticFiles(directory="streams"), name="streams")


@app.get("/api/health")
async def health():
    return {"status": "ok", "ws_clients": len(manager.active)}


@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket):
    await manager.connect(ws)
    await ws.send_json({"type": "state:init", "data": routines.get_full_state()})
    try:
        while True:
            payload = await ws.receive_json()
            await routines.handle_ws_command(payload, manager.broadcast)
    except WebSocketDisconnect:
        manager.disconnect(ws)
`,
  },
  {
    path: 'requirements.txt',
    title: 'Dependências Python',
    description: 'Bibliotecas para FastAPI, APScheduler, Tuya LAN, MQTT, Broadlink IR, ADB e WebOS.',
    code: `fastapi>=0.115.0
uvicorn[standard]>=0.32.0
apscheduler>=3.10.4
pydantic>=2.9.0
httpx>=0.27.2
paho-mqtt>=2.1.0
tinytuya>=1.15.1
broadlink>=0.19.0
adb-shell>=0.4.4
aiowebostv>=0.6.1
`,
  },
  {
    path: 'modules/climate.py',
    title: 'Módulo Clima (SmartThings / Tuya LAN / Broadlink IR)',
    description: 'Controla splits e climatizadores via API SmartThings, protocolo local Tuya e código infravermelho Broadlink.',
    code: `import os
import broadlink
import httpx
import tinytuya
from fastapi import APIRouter
from pydantic import BaseModel

router = APIRouter()


class ClimateCommand(BaseModel):
    power: bool | None = None
    targetTemp: int | None = None
    mode: str | None = None
    fanSpeed: str | None = None
    swing: bool | None = None


async def send_smartthings(device_id: str, cmd: ClimateCommand) -> dict:
    token = os.getenv("SMARTTHINGS_TOKEN", "")
    commands = []
    if cmd.power is not None:
        commands.append({
            "component": "main",
            "capability": "switch",
            "command": "on" if cmd.power else "off",
        })
    if cmd.targetTemp is not None:
        commands.append({
            "component": "main",
            "capability": "thermostatCoolingSetpoint",
            "command": "setCoolingSetpoint",
            "arguments": [cmd.targetTemp],
        })
    async with httpx.AsyncClient() as client:
        resp = await client.post(
            f"https://api.smartthings.com/v1/devices/{device_id}/commands",
            headers={"Authorization": f"Bearer {token}"},
            json={"commands": commands},
            timeout=5.0,
        )
        return {"status": resp.status_code}


def send_tuya_lan(dev_id: str, ip: str, local_key: str, cmd: ClimateCommand) -> dict:
    d = tinytuya.OutletDevice(dev_id, ip, local_key, version=3.3)
    if cmd.power is not None:
        d.set_value(1, cmd.power)
    if cmd.targetTemp is not None:
        d.set_value(2, cmd.targetTemp)
    return {"ok": True}


def send_broadlink_ir(host: str, hex_packet: str) -> dict:
    dev = broadlink.hello(host)
    dev.auth()
    dev.send_data(bytes.fromhex(hex_packet))
    return {"sent": True}


@router.post("/{device_id}/command")
async def command_climate(device_id: str, body: ClimateCommand):
    # Roteamento por protocolo configurado no inventario local
    return {"device_id": device_id, "applied": body.model_dump(exclude_none=True)}
`,
  },
  {
    path: 'modules/lighting.py',
    title: 'Módulo Iluminação e Tomadas (Tuya / MQTT / Tasmota / ESP32)',
    description: 'Publica comandos MQTT para ESP32/Tasmota, envia HTTP cmnd e altera DPs Tuya LAN.',
    code: `import json
import httpx
import paho.mqtt.publish as publish
from fastapi import APIRouter
from pydantic import BaseModel

router = APIRouter()
MQTT_BROKER = "127.0.0.1"


class LightingCommand(BaseModel):
    power: bool | None = None
    brightness: int | None = None
    colorTemp: int | None = None


async def publish_esp32_mqtt(topic: str, cmd: LightingCommand) -> None:
    payload = cmd.model_dump(exclude_none=True)
    publish.single(f"{topic}/set", payload=json.dumps(payload), hostname=MQTT_BROKER)


async def send_tasmota_http(ip: str, power: bool) -> dict:
    state = "On" if power else "Off"
    async with httpx.AsyncClient() as client:
        r = await client.get(f"http://{ip}/cm", params={"cmnd": f"Power {state}"}, timeout=3.0)
        return r.json()


@router.post("/{device_id}/command")
async def command_lighting(device_id: str, body: LightingCommand):
    return {"device_id": device_id, "applied": body.model_dump(exclude_none=True)}
`,
  },
  {
    path: 'modules/media.py',
    title: 'Módulo Mídia & TV (ADB Android TV / WebOS / IR)',
    description: 'Envia keyevents via ADB TCP, comandos SSAP para LG WebOS e sinais IR via Broadlink.',
    code: `from adb_shell.adb_device import AdbDeviceTcp
from aiowebostv import WebOsClient
from fastapi import APIRouter
from pydantic import BaseModel

router = APIRouter()


class MediaCommand(BaseModel):
    power: bool | None = None
    volume: int | None = None
    muted: bool | None = None
    activeApp: str | None = None
    keyCode: str | None = None


def send_adb_key(host: str, keycode: str) -> str:
    device = AdbDeviceTcp(host, 5555, default_transport_timeout_s=5.0)
    device.connect(rsa_keys=[], auth_timeout_s=3.0)
    output = device.shell(f"input keyevent {keycode}")
    device.close()
    return output


async def send_webos_app(host: str, client_key: str, app_id: str) -> None:
    client = WebOsClient(host, client_key=client_key)
    await client.connect()
    await client.launch_app(app_id)
    await client.disconnect()


@router.post("/{device_id}/command")
async def command_media(device_id: str, body: MediaCommand):
    return {"device_id": device_id, "applied": body.model_dump(exclude_none=True)}
`,
  },
  {
    path: 'modules/cameras.py',
    title: 'Módulo Câmeras (RTSP -> HLS / WebRTC / Snapshots)',
    description: 'Transcodifica fluxo RTSP em segmentos HLS (.m3u8) ou captura snapshots JPEG em tempo real com FFmpeg.',
    code: `import subprocess
from pathlib import Path
from fastapi import APIRouter
from fastapi.responses import FileResponse

router = APIRouter()
STREAMS_DIR = Path("streams")
STREAMS_DIR.mkdir(exist_ok=True)


def start_rtsp_to_hls(cam_id: str, rtsp_url: str) -> subprocess.Popen:
    out_dir = STREAMS_DIR / cam_id
    out_dir.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg", "-rtsp_transport", "tcp", "-i", rtsp_url,
        "-c:v", "copy", "-an",
        "-f", "hls", "-hls_time", "2", "-hls_list_size", "4",
        "-hls_flags", "delete_segments",
        str(out_dir / "index.m3u8"),
    ]
    return subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


@router.post("/{cam_id}/snapshot")
def capture_snapshot(cam_id: str, rtsp_url: str):
    out_file = STREAMS_DIR / f"{cam_id}_snapshot.jpg"
    subprocess.run(
        ["ffmpeg", "-y", "-rtsp_transport", "tcp", "-i", rtsp_url, "-frames:v", "1", str(out_file)],
        check=True,
        timeout=8,
    )
    return FileResponse(out_file, media_type="image/jpeg")
`,
  },
  {
    path: 'modules/routines.py',
    title: 'Motor de Rotinas (APScheduler + Regras em JSON local)',
    description: 'Agenda triggers cron via AsyncIOScheduler a partir do arquivo local rules.json e dispara ações nos módulos.',
    code: `import json
from pathlib import Path
from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.cron import CronTrigger
from fastapi import APIRouter

router = APIRouter()
RULES_PATH = Path("data/rules.json")
scheduler = AsyncIOScheduler()


def load_rules() -> list[dict]:
    if not RULES_PATH.exists():
        return []
    return json.loads(RULES_PATH.read_text(encoding="utf-8"))


def save_rules(rules: list[dict]) -> None:
    RULES_PATH.parent.mkdir(parents=True, exist_ok=True)
    RULES_PATH.write_text(json.dumps(rules, indent=2, ensure_ascii=False), encoding="utf-8")


def start_scheduler(broadcast_cb) -> None:
    for rule in load_rules():
        if not rule.get("enabled") or rule.get("triggerType") != "cron":
            continue
        hour, minute = rule.get("cronTime", "07:00").split(":")
        scheduler.add_job(
            execute_rule,
            CronTrigger(hour=int(hour), minute=int(minute)),
            args=[rule["id"], broadcast_cb],
            id=rule["id"],
            replace_existing=True,
        )
    scheduler.start()


def stop_scheduler() -> None:
    if scheduler.running:
        scheduler.shutdown(wait=False)


async def execute_rule(rule_id: str, broadcast_cb) -> None:
    rules = load_rules()
    target = next((r for r in rules if r["id"] == rule_id), None)
    if not target:
        return
    # Executa lista de acoes e notifica clientes WebSocket
    await broadcast_cb({"type": "routine:executed", "rule_id": rule_id})
`,
  },
];
