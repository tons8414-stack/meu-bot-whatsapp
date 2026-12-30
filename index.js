const express = require('express');
const pino = require('pino');
const fs = require('fs');
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = require('@whiskeysockets/baileys');

const NUMERO_BOT = '258841680177';
const NUMERO_DONO = '258858867544';

const app = express();
app.get('/', (req, res) => res.send('Bot online'));
app.listen(process.env.PORT || 3000, () => console.log('Servidor ligado'));

let compras = [], welcome = {}, codigoPedido = false, ligando = false;
try { compras = JSON.parse(fs.readFileSync('compras.json')); } catch {}
function salvar() { fs.writeFileSync('compras.json', JSON.stringify(compras, null, 2)); }
function normalizar(n) { return (n || '').replace(/\D/g, ''); }

async function iniciar() {
  if (ligando) return;
  ligando = true;

  const { state, saveCreds } = await useMultiFileAuthState('session');
  const { version } = await fetchLatestBaileysVersion();
  console.log('Versao WhatsApp:', version.join('.'));

  const sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: 'silent' }),
    browser: ['Ubuntu', 'Chrome', '20.0.04'],
    syncFullHistory: false,
    markOnlineOnConnect: false
  });

  if (!sock.authState.creds.registered && !codigoPedido) {
    codigoPedido = true;
    setTimeout(async () => {
      try {
        const codigo = await sock.requestPairingCode(NUMERO_BOT);
        console.log('================================');
        console.log('CODIGO DE PAREAMENTO:', codigo);
        console.log('Mete AGORA no WhatsApp do', NUMERO_BOT);
        console.log('================================');
      } catch (e) {
        console.log('Erro ao pedir codigo:', e.message);
        codigoPedido = false;
      }
    }, 6000);
  }

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', (u) => {
    if (u.connection === 'open') {
      console.log('BOT LIGADO!');
      ligando = false;
      codigoPedido = false;
    }
    if (u.connection === 'close') {
      ligando = false;
      const code = u.lastDisconnect?.error?.output?.statusCode;
      console.log('Desligou codigo:', code);
      if (code === DisconnectReason.loggedOut || code === 401) {
        console.log('Sessao invalida. Apaga a pasta session e faz deploy de novo.');
        return;
      }
      setTimeout(iniciar, 10000);
    }
  });

  sock.ev.on('group-participants.update', async (ev) => {
    if (ev.action === 'add' && welcome[ev.id]) {
      for (const p of ev.participants) {
        await sock.sendMessage(ev.id, { text: `Bem-vindo @${p.split('@')[0]}!`, mentions: [p] });
      }
    }
  });

  sock.ev.on('messages.upsert', async ({ messages }) => {
    const msg = messages[0];
    if (!msg.message || msg.key.fromMe) return;

    const from = msg.key.remoteJid;
    const sender = msg.key.participant || from;
    const isDono = normalizar(sender).includes(NUMERO_DONO);
    const texto = (msg.message.conversation || msg.message.extendedTextMessage?.text || '').trim();
    const cmd = texto.split(' ')[0].toLowerCase();
    const args = texto.slice(cmd.length).trim();
    const responder = (t) => sock.sendMessage(from, { text: t }, { quoted: msg });

    if (cmd === '.bot' || cmd === 'ping') return responder('Bot online ✅');

    if (cmd === '.menu') return responder('*MENU DO BOT*\n\n.bot\n.compra valor\n.venda valor\n.p\n.pp\n.picos\n.hoje\n.relatorio\n.detector\n.nano\n.welcome on/off\n.ban @pessoa\n.apagar\n.aviso texto\n.qr\n.code numero\n.pareamento\n.guarito\n.backup');

    if (cmd === '.compra' || cmd === '.venda') {
      if (!args) return responder(`Usa: ${cmd} 100`);
      compras.push({ tipo: cmd, valor: args, quem: sender, data: new Date().toISOString() });
      salvar();
      return responder(`Registado: ${cmd} ${args} ✅`);
    }

    if (['.hoje', '.relatorio', '.p', '.pp', '.picos'].includes(cmd)) {
      const hoje = new Date().toDateString();
      const lista = compras.filter(c => new Date(c.data).toDateString() === hoje);
      return responder(lista.length ? lista.map((c, i) => `${i + 1}. ${c.tipo} ${c.valor}`).join('\n') : 'Nenhum registo hoje.');
    }

    if (cmd === '.detector') return responder('Detector activo ✅');
    if (cmd === '.nano') return responder('Nano activo ✅');
    if (cmd === '.guarito') return responder('Guarito activo ✅');

    if (cmd === '.welcome') {
      if (!isDono) return responder('Só o dono pode usar.');
      welcome[from] = args === 'on';
      return responder(`Welcome ${args === 'on' ? 'ligado' : 'desligado'} ✅`);
    }

    if (cmd === '.aviso') {
      if (!isDono) return responder('Só o dono pode usar.');
      return responder(`📢 *AVISO*\n\n${args}`);
    }

    if (cmd === '.ban') {
      if (!isDono) return responder('Só o dono pode usar.');
      const alvo = msg.message.extendedTextMessage?.contextInfo?.mentionedJid?.[0];
      if (!alvo) return responder('Marca a pessoa: .ban @pessoa');
      await sock.groupParticipantsUpdate(from, [alvo], 'remove');
      return responder('Removido ✅');
    }

    if (cmd === '.apagar') {
      const ctx = msg.message.extendedTextMessage?.contextInfo;
      if (!ctx?.stanzaId) return responder('Responde à mensagem que queres apagar.');
      await sock.sendMessage(from, { delete: { remoteJid: from, fromMe: false, id: ctx.stanzaId, participant: ctx.participant } });
      return;
    }

    if (cmd === '.qr' || cmd === '.pareamento') return responder('O código aparece nos Logs do Render.');

    if (cmd === '.code') {
      const n = normalizar(args);
      if (!n) return responder('Usa: .code 25884xxxxxxx');
      try {
        const c = await sock.requestPairingCode(n);
        return responder(`Código para ${n}: *${c}*`);
      } catch {
        return responder('Erro ao gerar código.');
      }
    }

    if (cmd === '.backup') {
      if (!isDono) return responder('Só o dono pode usar.');
      return responder(`Backup: ${compras.length} registos guardados.`);
    }
  });
}

iniciar();
