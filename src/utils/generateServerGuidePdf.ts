import {jsPDF} from 'jspdf';

interface GuideBlock {
  type: 'step' | 'paragraph' | 'bullet' | 'code' | 'note';
  text: string;
}

const GUIDE_BLOCKS: GuideBlock[] = [
  {
    type: 'paragraph',
    text: 'Este guia apresenta o passo a passo completo para instalar e executar o Servidor Central Local DomusHub (Python + FastAPI + WebSocket + APScheduler + Mosquitto MQTT + FFmpeg) em um computador com CPU Core i5 de 5ª geração e 8 GB de RAM.',
  },
  {
    type: 'note',
    text: 'Hardware recomendado: Core i5 (5ª geração), 8 GB RAM, SSD de 64 GB ou mais e conexão de rede via cabo Ethernet no mesmo roteador dos dispositivos inteligentes. Usando "-c:v copy" no FFmpeg, várias câmeras 1080p funcionam com baixo uso de CPU.',
  },

  {type: 'step', text: 'Passo 1: Sistema Operacional e IP fixo'},
  {
    type: 'bullet',
    text: 'Instale o Ubuntu Server 24.04 LTS (ou Debian 12) sem interface gráfica para manter o consumo de memória abaixo de 1 GB em repouso.',
  },
  {
    type: 'bullet',
    text: 'No painel do seu roteador Wi-Fi, configure uma reserva de IP (DHCP estático) para o MAC address desse computador (exemplo: 192.168.1.10). Assim o endereço do servidor nunca muda ao reiniciar.',
  },

  {type: 'step', text: 'Passo 2: Instalar os pacotes do sistema'},
  {
    type: 'paragraph',
    text: 'Acesse o servidor pelo terminal (ou via SSH) e instale Python, FFmpeg, Mosquitto MQTT e ADB:',
  },
  {
    type: 'code',
    text: `sudo apt update && sudo apt upgrade -y
sudo apt install -y python3 python3-pip python3-venv ffmpeg mosquitto mosquitto-clients adb curl
sudo systemctl enable --now mosquitto`,
  },
  {
    type: 'bullet',
    text: 'ffmpeg: converte o fluxo RTSP das câmeras em HLS (.m3u8) e snapshots JPEG.',
  },
  {
    type: 'bullet',
    text: 'mosquitto: broker MQTT local para ESP32 e módulos Tasmota.',
  },
  {
    type: 'bullet',
    text: 'adb: utilitário opcional para testar comandos Android TV direto no terminal.',
  },

  {type: 'step', text: 'Passo 3: Criar a estrutura de pastas'},
  {
    type: 'paragraph',
    text: 'Crie os diretórios de módulos, dados (regras JSON) e fluxos de câmeras:',
  },
  {
    type: 'code',
    text: `mkdir -p ~/domushub/modules ~/domushub/data ~/domushub/streams
touch ~/domushub/modules/__init__.py
cd ~/domushub`,
  },
  {
    type: 'paragraph',
    text: 'A organização final de arquivos ficará assim:',
  },
  {
    type: 'code',
    text: `domushub/
|-- main.py
|-- requirements.txt
|-- .env
|-- data/
|   \`-- rules.json
|-- streams/
\`-- modules/
    |-- __init__.py
    |-- climate.py
    |-- lighting.py
    |-- media.py
    |-- cameras.py
    \`-- routines.py`,
  },

  {type: 'step', text: 'Passo 4: Criar o ambiente virtual Python e instalar dependências'},
  {
    type: 'paragraph',
    text: 'Isole as bibliotecas do projeto em um virtualenv (.venv) e instale o requirements.txt baixado na aba Servidor FastAPI do DomusHub:',
  },
  {
    type: 'code',
    text: `cd ~/domushub
python3 -m venv .venv
source .venv/bin/activate
pip install --upgrade pip
pip install -r requirements.txt`,
  },

  {type: 'step', text: 'Passo 5: Copiar os arquivos do servidor e regras'},
  {
    type: 'bullet',
    text: 'Na aba "Servidor FastAPI" da interface web, baixe main.py e requirements.txt para ~/domushub/.',
  },
  {
    type: 'bullet',
    text: 'Baixe os 5 módulos (climate.py, lighting.py, media.py, cameras.py e routines.py) para ~/domushub/modules/.',
  },
  {
    type: 'bullet',
    text: 'Na aba "Motor de Rotinas", clique em "Exportar rules.json" e salve em ~/domushub/data/rules.json.',
  },
  {
    type: 'paragraph',
    text: 'Importante: adicione estas duas funções ao final de ~/domushub/modules/routines.py para atender o WebSocket do main.py:',
  },
  {
    type: 'code',
    text: `def get_full_state() -> dict:
    return {"routines": load_rules()}


async def handle_ws_command(payload: dict, broadcast_cb) -> None:
    if payload.get("type") == "routine:run" and payload.get("id"):
        await execute_rule(payload["id"], broadcast_cb)`,
  },
  {
    type: 'note',
    text: 'As funções reais de envio (Tuya LAN, SmartThings API, Broadlink IR, MQTT, Tasmota HTTP, ADB e LG WebOS) já estão implementadas em cada módulo. Conecte-as ao seu dicionário de IPs/IDs dentro das rotas @router.post("/{device_id}/command").',
  },

  {type: 'step', text: 'Passo 6: Configurar variáveis de ambiente (.env)'},
  {
    type: 'paragraph',
    text: 'Crie o arquivo ~/domushub/.env com suas credenciais locais (apenas das integrações que você utilizar):',
  },
  {
    type: 'code',
    text: `SMARTTHINGS_TOKEN=seu_token_smartthings_aqui
MQTT_BROKER=127.0.0.1`,
  },

  {type: 'step', text: 'Passo 7: Testar o servidor manualmente'},
  {
    type: 'paragraph',
    text: 'Ative o ambiente virtual, carregue o .env e suba o Uvicorn na porta 8000:',
  },
  {
    type: 'code',
    text: `cd ~/domushub
source .venv/bin/activate
set -a; source .env; set +a
uvicorn main:app --host 0.0.0.0 --port 8000`,
  },
  {
    type: 'bullet',
    text: 'Teste de saúde: http://192.168.1.10:8000/api/health -> {"status":"ok","ws_clients":0}',
  },
  {
    type: 'bullet',
    text: 'Documentação interativa (Swagger): http://192.168.1.10:8000/docs',
  },
  {
    type: 'paragraph',
    text: 'Para encerrar o modo teste, pressione Ctrl + C.',
  },

  {type: 'step', text: 'Passo 8: Deixar rodando 24h automático (systemd)'},
  {
    type: 'paragraph',
    text: 'Crie o arquivo de serviço para que o servidor inicie automaticamente com o sistema e reinicie em caso de falha:',
  },
  {
    type: 'code',
    text: `sudo nano /etc/systemd/system/domushub.service`,
  },
  {
    type: 'paragraph',
    text: 'Cole o conteúdo abaixo (substitua SEU_USUARIO pelo seu usuário Linux):',
  },
  {
    type: 'code',
    text: `[Unit]
Description=DomusHub Local Server (FastAPI)
After=network.target mosquitto.service

[Service]
User=SEU_USUARIO
WorkingDirectory=/home/SEU_USUARIO/domushub
EnvironmentFile=/home/SEU_USUARIO/domushub/.env
ExecStart=/home/SEU_USUARIO/domushub/.venv/bin/uvicorn main:app --host 0.0.0.0 --port 8000
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target`,
  },
  {
    type: 'paragraph',
    text: 'Ative o serviço e acompanhe os logs:',
  },
  {
    type: 'code',
    text: `sudo systemctl daemon-reload
sudo systemctl enable --now domushub
sudo systemctl status domushub
journalctl -u domushub -f`,
  },

  {type: 'step', text: 'Passo 9: Liberar portas no firewall (opcional - ufw)'},
  {
    type: 'paragraph',
    text: 'Caso use o firewall ufw, permita acesso apenas a partir da sua rede local:',
  },
  {
    type: 'code',
    text: `sudo ufw allow from 192.168.1.0/24 to any port 8000 proto tcp
sudo ufw allow from 192.168.1.0/24 to any port 1883 proto tcp`,
  },

  {type: 'step', text: 'Passo 10: Conectar a interface web ao servidor local'},
  {
    type: 'bullet',
    text: 'Abra a aba "Servidor FastAPI" no DomusHub.',
  },
  {
    type: 'bullet',
    text: 'Em "Destino da API HTTP REST & WebSocket", informe http://192.168.1.10:8000 (o IP fixo do seu servidor).',
  },
  {
    type: 'bullet',
    text: 'Clique em "Aplicar Destino" para alternar a comunicação para o seu servidor local.',
  },
  {
    type: 'note',
    text: 'Dica para navegadores e câmeras: se uma página HTTPS bloquear requisições HTTP locais (mixed content), sirva o build da interface na própria LAN (ex.: http://192.168.1.10:8000) ou utilize um proxy HTTPS local como Caddy ou Nginx. Para câmeras em grade, prefira o sub-stream (resolução menor) para reduzir ainda mais o consumo de CPU.',
  },

  {type: 'step', text: 'Referência rápida: como cadastrar seus aparelhos'},
  {
    type: 'bullet',
    text: 'Ar-Condicionado (aba Clima -> Novo Ar-Condicionado): escolha Tuya LAN (IP, Device ID e Local Key), SmartThings API (Device ID + token no .env) ou Broadlink IR (IP do RM4/RM3 Mini).',
  },
  {
    type: 'bullet',
    text: 'Câmeras IP (aba Câmeras RTSP -> Nova Câmera): informe a URL RTSP, por exemplo rtsp://usuario:senha@192.168.1.95:554/stream1 (Tapo/TP-Link) ou /cam/realmonitor?channel=1&subtype=0 (Intelbras/Dahua).',
  },
  {
    type: 'bullet',
    text: 'Iluminação e Tomadas (aba Iluminação e Tomadas -> Novo Dispositivo): registre tópicos MQTT, endpoints Tasmota HTTP, pinos ESP32 ou dispositivos Tuya LAN.',
  },
];

export function generateServerGuidePdf(): void {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 16;
  const maxContentWidth = pageWidth - marginX * 2;
  const bottomLimit = pageHeight - 16;

  let y = 0;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > bottomLimit) {
      doc.addPage();
      y = 18;
    }
  };

  // Cabeçalho principal (página 1)
  doc.setFillColor(15, 23, 42); // slate-900
  doc.rect(0, 0, pageWidth, 38, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text('DomusHub Local — Guia do Servidor', marginX, 16);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(203, 213, 225); // slate-300
  doc.text(
    'Instalação passo a passo (Python FastAPI, WebSocket, Mosquitto MQTT, FFmpeg e systemd)',
    marginX,
    24,
  );
  doc.text(
    'Alvo: Core i5 (5ª geração)  |  8 GB RAM  |  Ubuntu Server 24.04 LTS ou Debian 12',
    marginX,
    31,
  );

  y = 48;

  for (const block of GUIDE_BLOCKS) {
    if (block.type === 'step') {
      ensureSpace(14);
      y += 3;
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.3);
      doc.line(marginX, y - 3, pageWidth - marginX, y - 3);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12);
      doc.setTextColor(15, 23, 42);
      const lines = doc.splitTextToSize(block.text, maxContentWidth) as string[];
      doc.text(lines, marginX, y + 2);
      y += lines.length * 6 + 3;
    } else if (block.type === 'paragraph') {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(51, 65, 85); // slate-700
      const lines = doc.splitTextToSize(block.text, maxContentWidth) as string[];
      ensureSpace(lines.length * 4.8 + 2);
      doc.text(lines, marginX, y);
      y += lines.length * 4.8 + 2.5;
    } else if (block.type === 'bullet') {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(51, 65, 85);
      const lines = doc.splitTextToSize(block.text, maxContentWidth - 5) as string[];
      ensureSpace(lines.length * 4.8 + 1.5);
      doc.text('-', marginX + 1.2, y);
      doc.text(lines, marginX + 5, y);
      y += lines.length * 4.8 + 1.8;
    } else if (block.type === 'code') {
      doc.setFont('courier', 'normal');
      doc.setFontSize(8.2);
      const rawLines = block.text.split('\n');
      const wrappedLines: string[] = [];
      for (const rawLine of rawLines) {
        if (rawLine === '') {
          wrappedLines.push('');
        } else {
          const split = doc.splitTextToSize(rawLine, maxContentWidth - 8) as string[];
          wrappedLines.push(...split);
        }
      }
      const lineHeight = 4.1;
      const boxHeight = wrappedLines.length * lineHeight + 6;
      ensureSpace(boxHeight + 3);

      doc.setFillColor(15, 23, 42);
      doc.roundedRect(marginX, y - 1, maxContentWidth, boxHeight, 1.8, 1.8, 'F');

      doc.setTextColor(226, 232, 240);
      let codeY = y + 4.2;
      for (const line of wrappedLines) {
        if (line !== '') {
          doc.text(line, marginX + 4, codeY);
        }
        codeY += lineHeight;
      }
      y += boxHeight + 3.5;
    } else if (block.type === 'note') {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.8);
      const lines = doc.splitTextToSize(block.text, maxContentWidth - 8) as string[];
      const boxHeight = lines.length * 4.4 + 6;
      ensureSpace(boxHeight + 3);

      doc.setFillColor(241, 245, 249); // slate-100
      doc.setDrawColor(203, 213, 225); // slate-300
      doc.setLineWidth(0.25);
      doc.roundedRect(marginX, y - 1, maxContentWidth, boxHeight, 1.5, 1.5, 'FD');

      doc.setTextColor(30, 41, 59);
      doc.text(lines, marginX + 4, y + 4);
      y += boxHeight + 3.5;
    }
  }

  // Rodapé com numeração em todas as páginas
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.25);
    doc.line(marginX, pageHeight - 12, pageWidth - marginX, pageHeight - 12);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('DomusHub Local — Guia de Instalação do Servidor', marginX, pageHeight - 7);
    doc.text(`Página ${i} de ${totalPages}`, pageWidth - marginX, pageHeight - 7, {
      align: 'right',
    });
  }

  doc.save('guia-servidor-domushub.pdf');
}
