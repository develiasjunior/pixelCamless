'use strict';
const $ = (id) => document.getElementById(id);

/* ============ 1) CONFIGURAÇÃO PELA URL (?sensibilidade=35&pulo=true&debug=true&avatar=cenoura) ============ */
const params = new URLSearchParams(location.search);
const numero = (nome, padrao) => { const v = parseFloat(params.get(nome)); return Number.isFinite(v) ? v : padrao; };
const booleano = (nome, padrao) => (params.has(nome) ? params.get(nome) !== 'false' : padrao);

const config = {
  sensibilidade: numero('sensibilidade', 35),   // volume mínimo (0 a 100) para a boca abrir: menor = mais sensível
  pulo: booleano('pulo', true),                 // salto ao começar a falar
  debug: booleano('debug', true),               // painel de calibragem (use ?debug=false para esconder, como no OBS)
  avatar: params.get('avatar') || 'cenoura'
};

/* ============ 2) AVATARES: pasta ./assets/<id>/ com um PNG por pose ============
   Poses possíveis: parado (olhos abertos, boca fechada), piscando (olhos fechados, boca fechada),
   falando (olhos abertos, boca aberta), falando-piscando (olhos fechados, boca aberta).
   Se uma pose não existir, a próxima da lista de ALTERNATIVAS é usada. */
const AVATARES = {
  'cenoura':         { nome: 'Cenoura fofa',    poses: ['piscando', 'falando', 'falando-piscando'] },
  'batata-samurai':  { nome: 'Batata samurai',  poses: ['parado', 'piscando', 'falando'] },
  'cenoura-samurai': { nome: 'Cenoura samurai', poses: ['parado'] },
  'milho':           { nome: 'Milho',           poses: ['parado'] },
  'brocolis':        { nome: 'Brócolis',        poses: ['parado'] },
  'tomate':          { nome: 'Tomate',          poses: ['parado'] }
};
const ALTERNATIVAS = {
  'parado':           ['parado', 'piscando', 'falando'],
  'piscando':         ['piscando', 'parado', 'falando-piscando'],
  'falando':          ['falando', 'parado', 'piscando'],
  'falando-piscando': ['falando-piscando', 'falando', 'piscando', 'parado']
};

/* ============ 3) ESTADO E RENDERIZAÇÃO (só mexe no DOM quando algo muda) ============ */
const estado = { falando: false, piscando: false };
let poses = {}, poseAtual = null, ultimoPulo = 0;

function aviso(texto) {
  console.warn('[Batata Tuber]', texto);                  // discreto: nada aparece na tela do OBS
  if (config.debug) $('status').textContent = texto;
}

function montarAvatar(id) {
  if (!AVATARES[id]) id = Object.keys(AVATARES)[0];
  config.avatar = id;
  $('poses').innerHTML = '';
  poses = {}; poseAtual = null;
  for (const nome of AVATARES[id].poses) {                // todas as imagens entram no DOM de uma vez (pré-carregadas)
    const img = new Image();
    img.className = 'pose'; img.alt = '';
    img.onerror = () => aviso('imagem não encontrada: ' + img.src);   // ajuda a achar caminho errado
    img.src = `./assets/${id}/${nome}.png`;
    $('poses').appendChild(img);
    poses[nome] = img;
  }
  atualizarPose();
}

function atualizarPose() {
  const desejada = estado.falando ? (estado.piscando ? 'falando-piscando' : 'falando')
                                  : (estado.piscando ? 'piscando' : 'parado');
  const nome = ALTERNATIVAS[desejada].find((n) => poses[n]);
  if (!nome || nome === poseAtual) return;
  if (poseAtual) poses[poseAtual].classList.remove('ativa');
  poses[nome].classList.add('ativa');
  poseAtual = nome;
}

function pular() {
  const el = $('pular');
  el.classList.remove('pulando'); void el.offsetWidth;     // reinicia a animação CSS
  el.classList.add('pulando');
}
$('pular').addEventListener('animationend', () => $('pular').classList.remove('pulando'));

function definirFalando(valor, agora) {
  if (valor === estado.falando) return;
  estado.falando = valor;
  $('poses').classList.toggle('falando', valor);
  if (valor && config.pulo && agora - ultimoPulo > 600) { ultimoPulo = agora; pular(); }
  atualizarPose();
}

/* ============ 4) VIDA: piscar e virar a cabeça (timers, sem custo por quadro) ============ */
function agendar(fn, min, max) {
  setTimeout(() => { fn(); agendar(fn, min, max); }, min + Math.random() * (max - min));
}
function piscar() {
  estado.piscando = true; atualizarPose();
  setTimeout(() => { estado.piscando = false; atualizarPose(); }, 140);
  if (Math.random() < 0.2) setTimeout(piscar, 320);        // às vezes pisca duas vezes
}
function virarCabeca() {
  const lado = Math.random() < 0.5 ? -1 : 1, forca = 0.4 + Math.random() * 0.6;
  const raiz = document.documentElement.style;
  raiz.setProperty('--giro', `${lado * forca * 5}deg`);
  raiz.setProperty('--deslize', `${lado * forca * 2}`);
  setTimeout(() => { raiz.setProperty('--giro', '0deg'); raiz.setProperty('--deslize', '0'); }, 1500 + Math.random() * 1500);
}

/* ============ 5) ÁUDIO: microfone via Web Audio API (nível de 0 a 100) ============
   O AudioContext e o AnalyserNode são criados UMA vez. Para trocar de microfone, só trocamos a "fonte"
   que alimenta o analisador, então o medidor de volume nunca quebra. */
class MicrofoneAnalisador {
  async iniciar(deviceId) {
    this.ctx = new AudioContext();
    this.analisador = this.ctx.createAnalyser();
    this.analisador.fftSize = 1024;
    this.buffer = new Float32Array(this.analisador.fftSize);
    this.aoClicar = () => this.ctx.resume();                // alguns navegadores só liberam o áudio após um clique
    addEventListener('click', this.aoClicar);
    try { await this.conectar(deviceId); }
    catch (err) { this.parar(); throw err; }                // falhou: limpa tudo e avisa quem chamou
  }
  // Liga (ou troca) o microfone. Pede o novo ANTES de soltar o antigo: se falhar, o antigo continua funcionando.
  async conectar(deviceId) {
    const audio = deviceId ? { deviceId: { exact: deviceId } } : true;
    const stream = await navigator.mediaDevices.getUserMedia({ audio });
    this.soltar();
    this.stream = stream;
    const faixa = stream.getAudioTracks()[0];
    this.nome = faixa?.label || 'microfone padrão';
    this.idAtual = faixa?.getSettings().deviceId || deviceId || '';
    this.origem = this.ctx.createMediaStreamSource(stream);
    this.origem.connect(this.analisador);
    if (faixa) faixa.onended = () => this.aoDesconectar && this.aoDesconectar();   // o aparelho foi desplugado
    this.ctx.resume();
  }
  soltar() {                                                 // desliga só o microfone, mantém o analisador
    if (this.origem) this.origem.disconnect();
    if (this.stream) this.stream.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    this.origem = this.stream = null;
  }
  parar() {
    this.soltar();
    removeEventListener('click', this.aoClicar);
    this.ctx.close();
  }
  nivel() {
    this.analisador.getFloatTimeDomainData(this.buffer);
    let soma = 0;
    for (const v of this.buffer) soma += v * v;
    const db = 20 * Math.log10(Math.sqrt(soma / this.buffer.length) || 1e-8);
    return Math.min(100, Math.max(0, ((db + 60) / 50) * 100));   // -60 dB = 0, -10 dB = 100
  }
}

/* Microfone escolhido, guardado no localStorage (o try/catch evita erro se o navegador bloquear o armazenamento) */
const CHAVE_MIC = 'batataTuber.microfoneId';
const guardado = {
  ler()    { try { return localStorage.getItem(CHAVE_MIC); } catch (e) { return null; } },
  salvar(id) { try { localStorage.setItem(CHAVE_MIC, id); } catch (e) {} },
  limpar() { try { localStorage.removeItem(CHAVE_MIC); } catch (e) {} }
};

let fonte = null, ocupado = false;                           // ocupado = está no meio de ligar (evita clique duplo)

function mostrarStatus(texto) { if (config.debug) $('status').textContent = texto; }

function atualizarBotaoMic(texto) {
  if (!config.debug) return;
  const ligado = !!fonte;
  $('btnMic').classList.toggle('ligado', ligado);
  $('btnMic').setAttribute('aria-pressed', ligado);
  $('micTexto').textContent = texto || (ligado ? 'Microfone ligado' : 'Microfone desligado');
  $('micSel').disabled = !ligado;
}

// Os nomes dos aparelhos só aparecem depois que o usuário libera o microfone; por isso listamos depois de ligar
async function atualizarListaMics() {
  if (!config.debug || !fonte) return;
  const sel = $('micSel');
  const mics = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
  sel.replaceChildren();
  mics.forEach((d, i) => sel.add(new Option(d.label || 'Microfone ' + (i + 1), d.deviceId)));
  if (fonte) sel.value = fonte.idAtual;
  if (sel.selectedIndex < 0) sel.selectedIndex = 0;
}

async function ligarAudio() {
  if (fonte) { fonte.ctx.resume(); return; }                 // já ligado: só destrava o áudio se estiver pausado
  if (ocupado) return;
  ocupado = true;
  atualizarBotaoMic('Ligando…');
  const id = guardado.ler();
  try {
    let nova = new MicrofoneAnalisador();
    try { await nova.iniciar(id); }
    catch (err) {
      // o microfone salvo não existe mais (desconectado/trocado): esquece ele e tenta o padrão
      if (id && (err.name === 'OverconstrainedError' || err.name === 'NotFoundError')) {
        guardado.limpar();
        aviso('O microfone salvo não está conectado. Usando o padrão.');
        nova = new MicrofoneAnalisador();
        await nova.iniciar(null);
      } else throw err;
    }
    nova.aoDesconectar = tratarDesconexao;
    fonte = nova;                                            // só vale depois de pronta
    mostrarStatus('Ouvindo: ' + fonte.nome + '. Fale e veja a barra.');
    atualizarListaMics();
  } catch (err) {
    fonte = null;
    aviso('áudio indisponível: ' + err.message);             // falha silenciosa: a batata continua viva
  } finally {
    ocupado = false;
    atualizarBotaoMic();
  }
}

function desligarAudio() {
  if (!fonte) return;
  fonte.parar();
  fonte = null;
  atualizarBotaoMic();
  mostrarStatus('Microfone desligado.');
}

async function trocarMic(id) {
  if (!fonte) return;
  try {
    await fonte.conectar(id);                                // mesmo AudioContext e analisador: o medidor segue funcionando
    guardado.salvar(id);
    mostrarStatus('Ouvindo: ' + fonte.nome);
  } catch (err) {
    aviso('não consegui trocar de microfone: ' + err.message);
    atualizarListaMics();                                    // volta o seletor para o microfone que continua ativo
  }
}

async function tratarDesconexao() {                          // o microfone em uso foi desplugado
  if (!fonte) return;
  try {
    await fonte.conectar(null);                              // tenta o microfone padrão
    guardado.limpar();
    mostrarStatus('Microfone desconectado. Voltei para o padrão: ' + fonte.nome);
    atualizarListaMics();
  } catch (err) {
    desligarAudio();
    aviso('microfone desconectado e nenhum outro disponível.');
  }
}

/* ============ 6) LOOP PRINCIPAL ============ */
let ultimaVoz = 0;
function loop(agora) {
  requestAnimationFrame(loop);   // agenda o próximo quadro primeiro: um erro não derruba mais o loop
  const nivel = fonte ? fonte.nivel() : 0;
  const limite = config.sensibilidade;
  if (nivel > limite) ultimaVoz = agora;
  definirFalando(nivel > limite || (estado.falando && agora - ultimaVoz < 120), agora);   // 120 ms de "respiro" evita tremida
  if (config.debug) {
    $('nivel').style.width = nivel + '%';
    $('nivel').classList.toggle('acima', nivel > limite);
    $('limiar').style.left = limite + '%';
    if (fonte && fonte.ctx && fonte.ctx.state === 'suspended')   // o navegador só libera o áudio depois de um clique
      $('status').textContent = 'O navegador pausou o áudio: clique em qualquer lugar da página.';
  }
}

/* ============ 7) PAINEL DE DEBUG (só com ?debug=true) ============ */
function iniciarDebug() {
  $('debug').hidden = false;
  const mostrar = () => { $('sens').value = config.sensibilidade; $('sensVal').textContent = config.sensibilidade; };
  mostrar();
  $('sens').addEventListener('input', (e) => { config.sensibilidade = Number(e.target.value); mostrar(); });
  for (const [id, a] of Object.entries(AVATARES)) $('avatarSel').add(new Option(a.nome, id));
  $('avatarSel').value = config.avatar;
  $('avatarSel').addEventListener('change', (e) => montarAvatar(e.target.value));
  $('puloChk').checked = config.pulo;
  $('puloChk').addEventListener('change', (e) => { config.pulo = e.target.checked; });
  atualizarBotaoMic();
  $('btnMic').addEventListener('click', () => (fonte ? desligarAudio() : ligarAudio()));   // um botão só: liga e desliga
  $('micSel').addEventListener('change', (e) => trocarMic(e.target.value));
  navigator.mediaDevices.addEventListener('devicechange', atualizarListaMics);   // plugou/desplugou um aparelho
  $('btnUrl').addEventListener('click', async () => {
    const q = new URLSearchParams({ avatar: config.avatar, sensibilidade: config.sensibilidade, pulo: config.pulo, debug: 'false' });   // a URL do OBS já esconde o painel
    const url = location.href.split(/[?#]/)[0] + '?' + q;
    try { await navigator.clipboard.writeText(url); $('status').textContent = 'URL copiada! Cole no OBS.'; }
    catch (e) { $('status').textContent = url; }
  });
}

/* ============ 8) GUIA COM ABAS ============ */
function iniciarGuia() {
  document.querySelectorAll('#abas button').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('#abas button, .aba').forEach((el) => el.classList.remove('ativa'));
    b.classList.add('ativa');
    $('aba-' + b.dataset.aba).classList.add('ativa');
  }));
  // Se existir ./assets/guia/<nome>.png, o print aparece no lugar do espaço reservado
  document.querySelectorAll('.print[data-img]').forEach((el) => {
    const img = new Image();
    img.onload = () => { el.replaceChildren(img); el.classList.add('ok'); };
    img.src = './assets/guia/' + el.dataset.img;
  });
}

/* ============ INÍCIO ============ */
// ?fundo=verde (ou azul, magenta, ou um código como 00b140): fundo de cor para usar Chroma Key no OBS.
// Sem esse parâmetro o fundo continua transparente.
const fundo = params.get('fundo');
if (fundo) {
  const cores = { verde: '#00b140', azul: '#0047bb', magenta: '#ff00ff' };
  (config.debug ? $('previa') : document.body).style.background = cores[fundo] || (/^[0-9a-f]{6}$/i.test(fundo) ? '#' + fundo : fundo);
}
montarAvatar(config.avatar);
if (config.debug) { document.body.classList.add('modo-debug'); iniciarDebug(); iniciarGuia(); }
agendar(piscar, 2000, 6000);
agendar(virarCabeca, 5000, 10000);
ligarAudio();
requestAnimationFrame(loop);