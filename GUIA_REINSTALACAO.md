# Guia de Reinstalação e Manutenção — DomusHub Local

Guarde este arquivo (no Google Drive, pendrive ou computador) para reinstalar ou recuperar o servidor rapidamente caso o sistema seja formatado ou corrompido.

- **Repositório:** `https://github.com/jeiksons/DomusHub.git`
- **Pasta no servidor:** `~/domushub-app`
- **Porta:** `3000`
- **Serviço:** `domushub-app.service`

---

## 1. Instalação do Zero (Ubuntu limpo)

### Passo 1 — Instalar dependências do sistema e Node.js 22
```bash
sudo apt update && sudo apt install -y git curl ffmpeg ntfs-3g exfatprogs
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
```

### Passo 2 — Baixar o DomusHub do GitHub e compilar
```bash
git clone https://github.com/jeiksons/DomusHub.git ~/domushub-app
cd ~/domushub-app
npm install
npm run build
```

### Passo 3 — Liberar montagem e formatação de HDs pela tela (rodar uma única vez)
```bash
cd ~/domushub-app
sudo bash scripts/setup-disk-helper.sh
```

### Passo 4 — Criar serviço automático e impedir suspensão do servidor
```bash
sudo tee /etc/systemd/system/domushub-app.service > /dev/null <<EOF
[Unit]
Description=DomusHub Local
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$USER
WorkingDirectory=$HOME/domushub-app
Environment=NODE_ENV=production
Environment=PORT=3000
ExecStart=$(which npx) tsx server.ts
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now domushub-app
sudo systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target
```

### Passo 5 — Verificar se está no ar e descobrir o IP
```bash
sudo systemctl status domushub-app --no-pager
hostname -I
```

Depois abra no navegador: `http://<IP_DO_SERVIDOR>:3000`

### Passo 6 — Reconectar o HD de gravações (sem apagar os arquivos)
1. Acesse a aba **Armazenamento**.
2. Clique em **Detectar Novo Disco**.
3. Clique em **Montar e Usar** (ou **Usar este disco**, se já estiver montado).

> **Atenção:** nunca use **Formatar e Usar** se quiser manter os arquivos que já existem no HD.

---

## 2. Atualização de Rotina (quando houver novidades no GitHub)

```bash
cd ~/domushub-app && git pull && npm run build && sudo bash scripts/setup-disk-helper.sh && sudo systemctl restart domushub-app
```

---

## 3. Backup e Restauração das Configurações

Os arquivos de configuração (câmeras cadastradas, rotinas, mapas e preferências) ficam em `~/domushub-app/data/`.

### Fazer backup (gera um arquivo `.tar.gz` na sua pasta pessoal)
```bash
tar -czf ~/domushub-backup-$(date +%Y-%m-%d).tar.gz -C ~/domushub-app data
```

### Baixar o backup para o seu computador (rodar no terminal do seu PC)
```bash
scp jeikson@192.168.0.57:~/domushub-backup-*.tar.gz .
```

### Restaurar o backup em uma instalação nova
*(Copie o arquivo `.tar.gz` para a pasta `~/` do servidor e rode:)*
```bash
sudo systemctl stop domushub-app
tar -xzf ~/domushub-backup-*.tar.gz -C ~/domushub-app
sudo systemctl start domushub-app
```

---

## 4. Comandos Úteis do Dia a Dia

### Ver status do serviço
```bash
sudo systemctl status domushub-app --no-pager
```

### Ver últimos logs (erros / inicialização / gravações)
```bash
sudo journalctl -u domushub-app -n 50 --no-pager
```

### Reiniciar o DomusHub
```bash
sudo systemctl restart domushub-app
```

### Ver discos conectados no servidor
```bash
lsblk -f
```

### Desmontar manualmente um disco (exemplo: `/mnt/domushub-sdb2`)
```bash
sudo umount /mnt/domushub-sdb2
```

### Atualizar o repositório caso o `git pull` reclame de arquivos locais em `data/`
```bash
cd ~/domushub-app
cp -r data ~/data-backup-temp
git fetch origin main && git reset --hard origin/main
rm -rf data && mv ~/data-backup-temp data
npm run build
sudo bash scripts/setup-disk-helper.sh
sudo systemctl restart domushub-app
```

---

## 5. Acesso SSH Rápido

```bash
ssh jeikson@192.168.0.57
```

*(Caso o IP do servidor mude no roteador, consulte com `hostname -I` no monitor do servidor ou na lista de dispositivos do roteador.)*
