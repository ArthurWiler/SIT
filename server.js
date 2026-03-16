// ==========================================
// SERVER VM FINAL
// ==========================================

require("dotenv").config();

const express = require("express");
const fs = require("fs");
const path = require("path");
const bodyParser = require("body-parser");
const bcrypt = require("bcryptjs");
const multer = require("multer");
const http = require("http");
const { WebSocketServer } = require("ws");
const { v4: uuidv4 } = require("uuid");
const { PDFDocument } = require("pdf-lib");

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

// ── Scrapers Node.js (require direto — sem child_process) ─────────
let runScraper, runScraperDER;
let runScraperTransversal, runScraperLongitudinal, runScraperCombinado;
try {
  ({ runScraper } = require("./acao_sap"));
} catch (_) {}
try {
  ({ runScraperDER } = require("./der_scrapper"));
} catch (_) {}
try {
  ({ runScraperTransversal } = require("./scrapper_transversal"));
} catch (_) {}
try {
  ({ runScraperLongitudinal } = require("./scrapper_longitudinal"));
} catch (_) {}
try {
  ({ runScraperCombinado } = require("./scrapper_combinado"));
} catch (_) {}

// ==========================================
// CONFIGURAÇÃO DE AMBIENTE
// ==========================================

const PORT = process.env.PORT || 3000;
const ROOT = process.env.ROOT_PATH || __dirname;
const UI_DIR = path.join(ROOT, "ui");

const DATA_DIR = path.join(__dirname, "data");
const UPLOADS_DIR = path.join(__dirname, "uploads_temp");
const LOGS_DIR = path.join(__dirname, "logs");
const DOCS_FIXOS_DIR = path.join(DATA_DIR, "documentos_fixos");

if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(LOGS_DIR)) fs.mkdirSync(LOGS_DIR, { recursive: true });
if (!fs.existsSync(DOCS_FIXOS_DIR))
  fs.mkdirSync(DOCS_FIXOS_DIR, { recursive: true });

// ── Jobs em execução (protocolar) ──────────────────────────────────
// Map<jobId, { status, logs[], startedAt, tipo }>
const activeJobs = new Map();

const JSON_DATA_DER = path.join(DATA_DIR, "dados_DER.json");
const JSON_DATA_FCA = path.join(DATA_DIR, "dados_FCA.json");
const OUTLOOK_JSON = path.join(DATA_DIR, "export_outlook.json");
const STATUSES_JSON = path.join(DATA_DIR, "statuses.json");
const USERS_JSON = path.join(DATA_DIR, "users.json");
const FERIAS_JSON = path.join(DATA_DIR, "ferias.json");

// ==========================================
// MIDDLEWARES
// ==========================================

app.use(bodyParser.json({ limit: "10mb" }));
app.use(bodyParser.urlencoded({ extended: true }));
app.use(express.static(UI_DIR));

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const name = Buffer.from(file.originalname, "latin1").toString("utf8");
    cb(null, name);
  },
});
const upload = multer({ storage, limits: { fileSize: 50 * 1024 * 1024 } });

// ==========================================
// WEBSOCKET — broadcast helper
// ==========================================

wss.on("connection", (ws) => {
  console.log("[ws] client connected");
  ws.on("error", console.error);
});

function wsBroadcast(type, payload) {
  const msg = JSON.stringify({ type, payload });
  wss.clients.forEach((client) => {
    if (client.readyState === 1 /* OPEN */) client.send(msg);
  });
}

// ==========================================
// UTILITÁRIOS
// ==========================================

/**
 * Converte dd/MM/yyyy → Date.
 * Retorna null se inválido.
 */
function parseDateBrazil(str) {
  if (!str) return null;
  // Se já vier no formato ISO YYYY-MM-DD, aceitar
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return new Date(str + "T12:00:00Z");
  const m = str.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return null;
  const [, dd, mm, yyyy] = m;
  const d = new Date(`${yyyy}-${mm}-${dd}T12:00:00Z`);
  if (isNaN(d)) return null;
  return d;
}

/** Converte Date ou ISO string → dd/MM/yyyy */
function toDateBR(input) {
  if (!input) return "";
  const d =
    typeof input === "string"
      ? new Date(input + (input.length === 10 ? "T12:00:00Z" : ""))
      : input;
  if (isNaN(d)) return String(input);
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = d.getUTCFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

/** Normaliza entrada de data: aceita dd/MM/yyyy ou YYYY-MM-DD → retorna YYYY-MM-DD (ISO) para armazenamento interno */
function normalizeToISO(str) {
  if (!str) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const m = str.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return str;
}

function readFileWithRetry(filePath, encoding = "utf8", maxRetries = 3) {
  for (let i = 0; i < maxRetries; i++) {
    try {
      return fs.readFileSync(filePath, encoding);
    } catch (err) {
      if (i === maxRetries - 1) throw err;
    }
  }
}

function writeFileWithRetry(filePath, content) {
  const temp = filePath + ".tmp";
  fs.writeFileSync(temp, content, "utf8");
  fs.renameSync(temp, filePath);
}

function loadJSON(file) {
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(readFileWithRetry(file));
  } catch (e) {
    console.error("Erro lendo JSON:", file, e.message);
    return null;
  }
}

function cleanupUploads(paths) {
  (paths || []).forEach((p) => {
    try {
      if (fs.existsSync(p)) fs.unlinkSync(p);
    } catch (_) {}
  });
}

// ==========================================
// FÉRIAS — UTILITÁRIOS
// ==========================================

/** Garante que ferias.json existe e retorna seu conteúdo. */
function loadFerias() {
  let data = loadJSON(FERIAS_JSON);
  if (data) return data;

  // Estrutura inicial com as regras de conflito do projeto
  data = {
    requests: [],
    conflicts: [
      ["C057840", "C060291", "C060182", "C060305"], // Grupo Lincon/Julio/Rodolfo/Matheus
      ["C060182", "C058552"], // Rodolfo ↔ Heloisa
      ["C057840", "E269936"], // Lincon ↔ Pedro Torga
      ["C060291", "E270056"], // Julio ↔ Laura
      ["C060305", "E269926"], // Matheus ↔ Pedro Couto
      ["C060305", "E269936"], // Matheus ↔ Pedro Torga
      ["C060305", "E269942"], // Matheus ↔ Adalgiza
      ["C057840", "E270056"], // Lincon ↔ Laura
      ["C060291", "E269942"], // Julio ↔ Adalgiza
    ],
  };
  writeFileWithRetry(FERIAS_JSON, JSON.stringify(data, null, 2));
  return data;
}

function saveFerias(data) {
  writeFileWithRetry(FERIAS_JSON, JSON.stringify(data, null, 2));
}

/**
 * Calcula end_date somando (days - 1) dias corridos a start_date.
 * O último dia é inclusivo, portanto 15 dias a partir de 2026-07-01 → 2026-07-15.
 */
function calcEndDate(startDateStr, days) {
  const d = new Date(startDateStr + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + days - 1);
  return d.toISOString().substring(0, 10);
}

/** Retorna true se [s1,e1] e [s2,e2] têm qualquer dia em comum. */
function periodsOverlap(s1, e1, s2, e2) {
  return s1 <= e2 && e1 >= s2;
}

/* Mescla os arquivos anexados */

async function mergeFiles(files, fieldName) {
  if (!files || files.length === 0) return [];

  // se tiver apenas um arquivo, não precisa mesclar
  if (files.length === 1) return [files[0].path];

  const merged = await PDFDocument.create();

  for (const f of files) {
    const bytes = fs.readFileSync(f.path);
    const pdf = await PDFDocument.load(bytes);

    const pages = await merged.copyPages(pdf, pdf.getPageIndices());
    pages.forEach((p) => merged.addPage(p));
  }

  const DOC_NAMES = {
    art: "ART",
    cnpj: "Cartao_CNPJ",
    contrato: "Contrato_Social",
    cronograma: "Cronograma_Execucao",
    identificacao: "Documento_Identificacao",
    estatuto: "Estatuto",
    sinalizacao: "Projeto_Sinalizacao",
    requerimento: "Requerimento",
    ocupacao: "Projeto_Ocupacao",
    projeto: "Projeto_Tecnico",
    anexos: "Anexos",
  };

  const nome = DOC_NAMES[fieldName] || fieldName;
  const out = path.join(UPLOADS_DIR, `${nome}.pdf`);

  const mergedBytes = await merged.save();
  fs.writeFileSync(out, mergedBytes);

  return [out];
}

/**
 * Dada uma matrícula, retorna todas as matrículas com que ela conflita.
 * Cada entrada de `conflicts` é um array; se M está no array,
 * todos os outros membros são pares conflitantes.
 */
function getConflictPeers(matricula, conflicts) {
  const m = matricula.toUpperCase();
  const peers = new Set();
  (conflicts || []).forEach((group) => {
    const norm = group.map((x) => x.toUpperCase());
    if (norm.includes(m))
      norm.forEach((x) => {
        if (x !== m) peers.add(x);
      });
  });
  return peers;
}

/**
 * Verifica conflitos para uma nova solicitação.
 * Retorna null se OK, ou { error, conflicting_id } se há bloqueio.
 */
function checkConflicts(matricula, start, end, requests, conflicts) {
  const peers = getConflictPeers(matricula, conflicts);
  if (!peers.size) return null;

  for (const r of requests) {
    if (["rejected", "expired"].includes(r.status)) continue;
    if (!peers.has(r.matricula.toUpperCase())) continue;
    if (periodsOverlap(start, end, r.start_date, r.end_date)) {
      return {
        error: `Conflito com solicitação de ${r.name} (${r.start_date} a ${r.end_date}).`,
        conflicting_id: r.id,
      };
    }
  }
  return null;
}

// ==========================================
// NORMALIZAÇÃO DE DADOS (SIT — inalterado)
// ==========================================

function parseJSONData(jsonPath, dv) {
  const raw = loadJSON(jsonPath);
  if (!raw) return { headers: [], rows: [] };

  const headers = [
    "Processo",
    "Tipo",
    "Descrição",
    "Situação",
    "Data/Hora",
    "Assunto",
    "Email",
    "Data",
    "Relatório",
    "Avaliação",
    "Link",
    "De",
    "Para",
    "CC",
    "NS",
    "Modalidade",
  ];
  const rows = [];
  const processosData = raw.processos || raw;
  const SEP = "\n\n||||\n\n";
  const safe = (v) => (v == null ? "" : String(v));

  Object.keys(processosData || {}).forEach((key) => {
    const entry = processosData[key];
    if (!entry) return;

    const proc = entry.processo || entry.Processo || key || "";
    const data = entry.data || entry.Data || "";
    const tipo = entry.tipo || entry.Tipo || dv || "";
    const descricao =
      entry.descricao || entry.Descrição || entry.descrição || "";
    const situacao = entry.situacao || entry.Situacao || entry.Situação || "";
    const NS = entry.NS || entry.ns || "";
    const Modalidade = entry.Modalidade || entry.modalidade || "";

    let emailsRaw = [];
    if (Array.isArray(entry.emails)) emailsRaw = entry.emails;
    else if (entry.emails && typeof entry.emails === "object")
      emailsRaw = Object.values(entry.emails);

    const emailsArr = emailsRaw.map((e) => ({
      data_hora: safe(e.data_hora || e.data || ""),
      assunto: safe(e.assunto || e.subject || ""),
      mensagem: safe(e.mensagem || e.email || e.body || ""),
      de: safe(e.de || e.from || ""),
      para: safe(e.para || e.to || ""),
      cc: safe(e.cc || ""),
    }));

    let docsRaw = [];
    if (Array.isArray(entry.documentos)) docsRaw = entry.documentos;
    else if (entry.documentos && typeof entry.documentos === "object")
      docsRaw = Object.values(entry.documentos);

    const docsArr = docsRaw.map((d) => ({
      relatorio: safe(d.relatorio || d.Relatório || d.title || ""),
      avaliacao: safe(d.avaliacao || d.Avaliacao || d.status || ""),
      arquivo_url: safe(d.arquivo_url || d.link || d.url || ""),
      arquivo_nome: safe(d.arquivo_nome || ""),
    }));

    const join = (arr) => arr.filter(Boolean).join(SEP);

    const obj = {
      Processo: proc,
      Tipo: tipo,
      Descrição: descricao,
      Situação: situacao,
      "Data/Hora": join(emailsArr.map((e) => e.data_hora)),
      Assunto: join(emailsArr.map((e) => e.assunto)),
      Email: join(emailsArr.map((e) => e.mensagem)),
      Data: data,
      Relatório: join(docsArr.map((d) => d.relatorio)),
      Avaliação: join(docsArr.map((d) => d.avaliacao)),
      Link: join(docsArr.map((d) => d.arquivo_url)),
      De: join(emailsArr.map((e) => e.de)),
      Para: join(emailsArr.map((e) => e.para)),
      CC: join(emailsArr.map((e) => e.cc)),
      NS: NS,
      Modalidade: Modalidade,
    };
    obj.__process = proc;
    obj.__emails = emailsArr;
    obj.__documents = docsArr;
    obj.__dv = dv || "UNKNOWN";
    rows.push(obj);
  });

  return { headers, rows, dv: dv || "UNKNOWN" };
}

// ==========================================
// ROTAS EXISTENTES (inalteradas)
// ==========================================

app.get("/api/rows", (req, res) => {
  try {
    const der = parseJSONData(JSON_DATA_DER, "DER");
    const fca = parseJSONData(JSON_DATA_FCA, "FCA");
    const outlook = parseJSONData(OUTLOOK_JSON, "OUTLOOK");
    const rows = [...der.rows, ...fca.rows, ...outlook.rows];
    const statuses = loadJSON(STATUSES_JSON) || {};
    rows.forEach((r) => {
      const s = statuses[r.__process] || {};
      r.__status = s.status || "";
      r.__statusNote = s.note || "";
      r.__statusUser = s.user || "";
      r.__statusTs = s.timestamp || "";
    });
    res.json({ headers: der.headers, rows });
  } catch (e) {
    console.error("Erro /api/rows:", e);
    res.status(500).json({ error: "Erro ao carregar dados" });
  }
});

app.get("/api/statuses", (req, res) => res.json(loadJSON(STATUSES_JSON) || {}));

app.post("/api/status", (req, res) => {
  const { payload, username } = req.body;
  if (!payload?.process)
    return res.status(400).json({ error: "Processo inválido" });
  const statuses = loadJSON(STATUSES_JSON) || {};
  statuses[payload.process] = {
    status: payload.status || "",
    note: payload.note || "",
    user: username || "unknown",
    timestamp: new Date().toISOString(),
  };
  writeFileWithRetry(STATUSES_JSON, JSON.stringify(statuses, null, 2));
  res.json({ ok: true });
});

app.post("/api/mark", (req, res) => {
  req.url = "/api/status";
  app._router.handle(req, res);
});

app.post("/api/complete-registration", (req, res) => {
  const { matricula, nome, email, senha } = req.body;
  if (!matricula || !nome || !email || !senha)
    return res
      .status(400)
      .json({ success: false, message: "Campos obrigatórios" });
  const usersData = loadJSON(USERS_JSON);
  if (!usersData?.users)
    return res
      .status(500)
      .json({ success: false, message: "Base de usuários inválida" });
  const user = usersData.users[matricula];
  if (!user)
    return res
      .status(404)
      .json({ success: false, message: "Usuário não encontrado" });
  if (senha.length < 6)
    return res
      .status(400)
      .json({ success: false, message: "Senha mínima: 6 caracteres" });
  user.nome = nome;
  user.email = email;
  user.senha = bcrypt.hashSync(senha, 10);
  user.primeiroAcesso = false;
  user.ultimoAcesso = new Date().toISOString();
  writeFileWithRetry(USERS_JSON, JSON.stringify(usersData, null, 2));
  res.json({
    success: true,
    user: {
      matricula,
      nome,
      email,
      perfil: user.perfil,
      primeiroAcesso: false,
    },
  });
});

app.post("/api/login", (req, res) => {
  const { matricula, senha } = req.body;
  const usersData = loadJSON(USERS_JSON);
  if (!usersData?.users)
    return res.json({ success: false, error: "Base de usuários inválida" });
  const user = usersData.users[matricula];
  if (!user)
    return res.json({ success: false, error: "Matrícula não encontrada" });
  const isBcrypt = user.senha?.startsWith("$2");
  const senhaOk = isBcrypt
    ? bcrypt.compareSync(senha, user.senha)
    : user.senha === senha;
  if (!senhaOk) return res.json({ success: false, error: "Senha incorreta" });
  res.json({
    success: true,
    user: {
      matricula,
      nome: user.nome,
      email: user.email,
      perfil: user.perfil,
      primeiroAcesso: user.primeiroAcesso || false,
    },
  });
});

app.post("/api/scrapper", async (req, res) => {
  if (!runScraper)
    return res
      .status(501)
      .json({ success: false, error: "acao_sap não encontrado." });
  const { rows, credentials, nota } = req.body;
  const sapRows = Array.isArray(rows) ? rows : [{ nota: nota || "" }];
  if (!credentials?.email || !credentials?.password)
    return res
      .status(400)
      .json({ success: false, error: "Credenciais não informadas." });
  const logs = [];
  try {
    const result = await runScraper(sapRows, credentials, (p) => {
      const m = `[${p.current}/${p.total}] ${Math.round(p.percentage)}%`;
      logs.push(m);
    });
    res.json({ ...result, logs });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message, logs });
  }
});

app.post(
  "/api/protocolar-der",
  upload.fields([
    { name: "anexos", maxCount: 20 },
    { name: "art", maxCount: 5 },
    { name: "cnpj", maxCount: 5 },
    { name: "contrato", maxCount: 5 },
    { name: "cronograma", maxCount: 5 },
    { name: "identificacao", maxCount: 5 },
    { name: "estatuto", maxCount: 5 },
    { name: "sinalizacao", maxCount: 5 },
    { name: "requerimento", maxCount: 5 },
    { name: "ocupacao", maxCount: 5 },
    { name: "projeto", maxCount: 5 },
  ]),
  async (req, res) => {
    if (!runScraperDER)
      return res
        .status(501)
        .json({ success: false, error: "der_scrapper não encontrado." });
    let payload;
    try {
      payload = JSON.parse(req.body.payload || "{}");
    } catch (e) {
      return res
        .status(400)
        .json({ success: false, error: "Payload inválido: " + e.message });
    }

    // Validar NS
    if (!payload.ns || !payload.ns.trim()) {
      return res
        .status(400)
        .json({ success: false, error: "Campo NS é obrigatório." });
    }

    const credentials = {
      email: payload.der_email || process.env.DER_USER || "",
      password: payload.der_password || process.env.DER_PWD || "",
    };

    // Coletar todos os anexos (todos os campos de documento)
    const DOC_FIELDS = [
      "art",
      "cnpj",
      "contrato",
      "cronograma",
      "identificacao",
      "estatuto",
      "sinalizacao",
      "requerimento",
      "ocupacao",
      "anexos",
      "projeto",
    ];
    const allFiles = [];
    if (req.files) {
      DOC_FIELDS.forEach((field) => {
        (req.files[field] || []).forEach((f) => allFiles.push(f));
      });
    }
    const anexosPaths = allFiles.map((f) => f.path);
    payload.anexos = anexosPaths;

    // Armazenar caminhos separados por tipo de documento
    for (const field of DOC_FIELDS) {
      const files = req.files?.[field] || [];

      payload[`${field}_paths`] = await mergeFiles(files, field);
    }

    // Injetar documentos fixos (rota legada)
    const legacyJobDir = path.join(UPLOADS_DIR, "legacy_" + Date.now());
    fs.mkdirSync(legacyJobDir, { recursive: true });
    const fixosPaths = injectDocumentosFixos(legacyJobDir, payload);
    if (fixosPaths.length > 0) {
      console.log(
        `[protocolar-legacy] ${fixosPaths.length} documento(s) fixo(s) injetado(s)`,
      );
    }

    try {
      const result = await runScraperDER(
        payload,
        credentials,
        ({ step, total, message }) =>
          console.log(`[der] [${step}/${total}] ${message}`),
      );
      res.json(result);
    } catch (err) {
      res.status(500).json({ success: false, error: err.message, logs: [] });
    } finally {
      cleanupUploads(anexosPaths);
      cleanupJobDir(legacyJobDir);
    }
  },
);

// ==========================================
// PROTOCOLAR DER — NOVOS ENDPOINTS (3 tipos)
// ==========================================

/**
 * Categorias de documento reconhecidas pelo portal DER.
 * Usado para mapear documentos fixos às chaves {docType}_paths do payload.
 */
const DOC_TYPE_KEYS = [
  "art",
  "cnpj",
  "contrato",
  "cronograma",
  "identificacao",
  "estatuto",
  "sinalizacao",
  "requerimento",
  "ocupacao",
];

/**
 * Copia documentos fixos para o diretório do job E injeta os caminhos
 * diretamente nas chaves {docType}_paths do payload, para que os
 * scrappers os enviem junto com os demais documentos.
 *
 * Convenção de nomenclatura na pasta documentos_fixos/:
 *   cnpj_CEMIG.pdf        → categoria "cnpj"
 *   contrato_Social.pdf   → categoria "contrato"
 *   estatuto_CEMIG.pdf    → categoria "estatuto"
 *   identificacao_RT.pdf  → categoria "identificacao"
 *
 * O prefixo antes do primeiro "_" ou "." (sem extensão) deve coincidir
 * com uma das chaves de DOC_TYPE_KEYS. Arquivos que não casarem com
 * nenhuma categoria são logados como aviso e ignorados.
 *
 * @param {string} jobDir  — diretório temporário do job
 * @param {object} payload — payload que será enviado ao scrapper (mutado in-place)
 * @returns {string[]}     — lista de caminhos copiados (para cleanup)
 */
function injectDocumentosFixos(jobDir, payload) {
  const fixosDestDir = path.join(jobDir, "documentos_fixos");
  if (!fs.existsSync(fixosDestDir))
    fs.mkdirSync(fixosDestDir, { recursive: true });

  const copiedPaths = [];
  if (!fs.existsSync(DOCS_FIXOS_DIR)) return copiedPaths;

  const files = fs
    .readdirSync(DOCS_FIXOS_DIR)
    .filter((f) => !f.startsWith("."));

  files.forEach((f) => {
    const src = path.join(DOCS_FIXOS_DIR, f);

    // Ignorar diretórios
    try {
      if (!fs.statSync(src).isFile()) return;
    } catch (_) {
      return;
    }

    const dest = path.join(fixosDestDir, f);
    try {
      fs.copyFileSync(src, dest);
      copiedPaths.push(dest);
    } catch (e) {
      console.error(`[documentos_fixos] Erro ao copiar ${f}: ${e.message}`);
      return;
    }

    // Detectar categoria pelo prefixo do nome do arquivo
    const nameLower = f.toLowerCase();
    let matched = false;
    for (const docKey of DOC_TYPE_KEYS) {
      if (
        nameLower.startsWith(docKey + "_") ||
        nameLower.startsWith(docKey + ".")
      ) {
        const pathKey = `${docKey}_paths`;
        if (!Array.isArray(payload[pathKey])) payload[pathKey] = [];
        payload[pathKey].push(dest);
        console.log(`[documentos_fixos] ${f} → ${pathKey}`);
        matched = true;
        break;
      }
    }

    if (!matched) {
      console.warn(
        `[documentos_fixos] ⚠ "${f}" não corresponde a nenhuma categoria (${DOC_TYPE_KEYS.join(", ")}). Arquivo ignorado.`,
      );
    }
  });

  return copiedPaths;
}

/**
 * Limpa diretório do job recursivamente.
 */
function cleanupJobDir(jobDir) {
  try {
    if (fs.existsSync(jobDir)) {
      fs.rmSync(jobDir, { recursive: true, force: true });
      console.log(`[cleanup] Removido: ${jobDir}`);
    }
  } catch (e) {
    console.error(`[cleanup] Erro ao remover ${jobDir}: ${e.message}`);
  }
}

/**
 * Retorna o scrapper correto baseado no tipo.
 */
function getScrapperByTipo(tipo) {
  switch (tipo) {
    case "transversal":
      return runScraperTransversal || runScraperDER;
    case "longitudinal":
      return runScraperLongitudinal || runScraperDER;
    case "combinada":
      return runScraperCombinado || runScraperDER;
    default:
      return null;
  }
}

/**
 * GET /api/documentos-fixos
 * Retorna lista de documentos fixos disponíveis.
 */
app.get("/api/documentos-fixos", (req, res) => {
  try {
    if (!fs.existsSync(DOCS_FIXOS_DIR)) {
      return res.json({ ok: true, files: [] });
    }
    const files = fs
      .readdirSync(DOCS_FIXOS_DIR)
      .filter((f) => !f.startsWith("."))
      .filter((f) => {
        try {
          return fs.statSync(path.join(DOCS_FIXOS_DIR, f)).isFile();
        } catch (_) {
          return false;
        }
      })
      .map((f) => {
        const stats = fs.statSync(path.join(DOCS_FIXOS_DIR, f));
        const nameLower = f.toLowerCase();
        let categoria = null;
        for (const docKey of DOC_TYPE_KEYS) {
          if (
            nameLower.startsWith(docKey + "_") ||
            nameLower.startsWith(docKey + ".")
          ) {
            categoria = docKey;
            break;
          }
        }
        return { name: f, size: stats.size, categoria };
      });
    res.json({ ok: true, files });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

/**
 * POST /api/protocolar-der/:tipo
 * :tipo = transversal | longitudinal | combinada
 * Dispara o scrapper correspondente de forma assíncrona.
 * Retorna 202 Accepted com jobId.
 */
app.post(
  "/api/protocolar-der/:tipo",
  upload.fields([
    { name: "anexos", maxCount: 20 },
    { name: "art", maxCount: 5 },
    { name: "cnpj", maxCount: 5 },
    { name: "contrato", maxCount: 5 },
    { name: "cronograma", maxCount: 5 },
    { name: "identificacao", maxCount: 5 },
    { name: "estatuto", maxCount: 5 },
    { name: "sinalizacao", maxCount: 5 },
    { name: "requerimento", maxCount: 5 },
    { name: "ocupacao", maxCount: 5 },
    { name: "projeto", maxCount: 5 },
  ]),
  async (req, res) => {
    const tipo = req.params.tipo;
    if (!["transversal", "longitudinal", "combinada"].includes(tipo)) {
      return res
        .status(400)
        .json({ success: false, error: `Tipo inválido: ${tipo}` });
    }

    const scraperFn = getScrapperByTipo(tipo);
    if (!scraperFn) {
      return res.status(501).json({
        success: false,
        error: `Scrapper para "${tipo}" não encontrado.`,
      });
    }

    let payload;
    try {
      payload = JSON.parse(req.body.payload || "{}");
    } catch (e) {
      return res
        .status(400)
        .json({ success: false, error: "Payload inválido: " + e.message });
    }

    if (!payload.ns || !payload.ns.trim()) {
      return res
        .status(400)
        .json({ success: false, error: "Campo NS é obrigatório." });
    }

    const jobId = uuidv4();
    const jobDir = path.join(UPLOADS_DIR, jobId);
    fs.mkdirSync(jobDir, { recursive: true });

    const credentials = {
      email: payload.der_email || process.env.DER_USER || "",
      password: payload.der_password || process.env.DER_PWD || "",
    };

    // Coletar e mover arquivos do usuário para jobDir
    const DOC_FIELDS = [
      "art",
      "cnpj",
      "contrato",
      "cronograma",
      "identificacao",
      "estatuto",
      "sinalizacao",
      "requerimento",
      "ocupacao",
      "anexos",
      "projeto",
    ];
    const allFiles = [];
    if (req.files) {
      DOC_FIELDS.forEach((field) => {
        (req.files[field] || []).forEach((f) => allFiles.push(f));
      });
    }
    const anexosPaths = allFiles.map((f) => f.path);
    payload.anexos = anexosPaths;

    // Merge PDFs por tipo
    for (const field of DOC_FIELDS) {
      const files = req.files?.[field] || [];
      payload[`${field}_paths`] = await mergeFiles(files, field);
    }

    // Injetar documentos fixos nas categorias corretas do payload
    const fixosPaths = injectDocumentosFixos(jobDir, payload);
    if (fixosPaths.length > 0) {
      console.log(
        `[protocolar] ${fixosPaths.length} documento(s) fixo(s) injetado(s) para job ${jobId}`,
      );
    }

    // Registrar job
    activeJobs.set(jobId, {
      status: "running",
      tipo,
      logs: [],
      startedAt: new Date().toISOString(),
      result: null,
    });

    // Retornar imediatamente
    res
      .status(202)
      .json({ success: true, jobId, message: `Job ${tipo} iniciado.` });

    // Executar scrapper em background
    (async () => {
      const job = activeJobs.get(jobId);
      try {
        const result = await scraperFn(
          payload,
          credentials,
          ({ step, total, message }) => {
            const logMsg = `[${step}/${total}] ${message}`;
            console.log(`[der:${tipo}] ${logMsg}`);
            if (job)
              job.logs.push({
                ts: new Date().toISOString(),
                level: "INFO",
                source: "VM",
                message: logMsg,
              });
            wsBroadcast("protocolar-log", {
              jobId,
              ts: new Date().toISOString(),
              level: "INFO",
              source: "VM",
              message: logMsg,
            });
          },
          jobId,
        );

        if (job) {
          job.status = result.success ? "success" : "failed";
          job.result = result;
          if (Array.isArray(result.logs)) {
            result.logs.forEach((l) => {
              job.logs.push({
                ts: new Date().toISOString(),
                level: "INFO",
                source: "VM",
                message: l,
              });
            });
          }
        }

        wsBroadcast("protocolar-status", {
          jobId,
          status: result.success ? "success" : "failed",
          message: result.message || result.error || "",
        });
      } catch (err) {
        console.error(`[der:${tipo}] ERRO:`, err.message);
        if (job) {
          job.status = "failed";
          job.result = { success: false, error: err.message, logs: [] };
          job.logs.push({
            ts: new Date().toISOString(),
            level: "ERROR",
            source: "VM",
            message: err.message,
          });
        }
        wsBroadcast("protocolar-status", {
          jobId,
          status: "failed",
          message: err.message,
        });
      } finally {
        // Limpeza
        cleanupUploads(anexosPaths);
        cleanupJobDir(jobDir);
      }
    })();
  },
);

/**
 * GET /api/protocolar/logs/:jobId
 * Retorna logs do job (polling). Query: ?offset=N
 */
app.get("/api/protocolar/logs/:jobId", (req, res) => {
  const { jobId } = req.params;
  const offset = parseInt(req.query.offset || "0", 10);

  const job = activeJobs.get(jobId);

  // Tentar ler do arquivo de log se job não está em memória
  if (!job) {
    const logFile = path.join(LOGS_DIR, `${jobId}.log`);
    if (fs.existsSync(logFile)) {
      const lines = fs
        .readFileSync(logFile, "utf8")
        .split("\n")
        .filter(Boolean);
      const logs = lines.slice(offset).map((line) => {
        const match = line.match(/^\[(.+?)\] \[(.+?)\] (.+)$/);
        if (match)
          return {
            ts: match[1],
            level: match[2],
            source: "VM",
            message: match[3],
          };
        return {
          ts: new Date().toISOString(),
          level: "INFO",
          source: "VM",
          message: line,
        };
      });
      return res.json({ jobId, status: "unknown", logs, offset: lines.length });
    }
    return res.status(404).json({ error: "Job não encontrado." });
  }

  const logs = job.logs.slice(offset);
  res.json({
    jobId,
    status: job.status,
    logs,
    offset: job.logs.length,
  });
});

/**
 * GET /api/protocolar/status/:jobId
 * Status final do job.
 */
app.get("/api/protocolar/status/:jobId", (req, res) => {
  const { jobId } = req.params;
  const job = activeJobs.get(jobId);
  if (!job) return res.status(404).json({ error: "Job não encontrado." });

  res.json({
    jobId,
    status: job.status,
    tipo: job.tipo,
    startedAt: job.startedAt,
    result: job.result,
  });
});

/**
 * POST /api/protocolar/cancel/:jobId
 * Marca job como cancelado (cancellation soft — o scrapper não suporta abort nativo).
 */
app.post("/api/protocolar/cancel/:jobId", (req, res) => {
  const { jobId } = req.params;
  const job = activeJobs.get(jobId);
  if (!job) return res.status(404).json({ error: "Job não encontrado." });
  if (job.status !== "running")
    return res.json({ ok: true, message: "Job já finalizado." });

  job.status = "cancelled";
  job.logs.push({
    ts: new Date().toISOString(),
    level: "WARN",
    source: "APP",
    message: "Job cancelado pelo usuário.",
  });
  wsBroadcast("protocolar-status", {
    jobId,
    status: "cancelled",
    message: "Cancelado pelo usuário.",
  });

  res.json({ ok: true, message: "Job marcado como cancelado." });
});

// ==========================================
// FÉRIAS — ROTAS
// ==========================================

/**
 * GET /api/ferias
 * Query: ?status=pending  ?matricula=C060305  ?month=2026-07
 */
app.get("/api/ferias", (req, res) => {
  const data = loadFerias();
  let list = data.requests || [];

  if (req.query.status)
    list = list.filter((r) => r.status === req.query.status);
  if (req.query.matricula)
    list = list.filter(
      (r) => r.matricula.toUpperCase() === req.query.matricula.toUpperCase(),
    );

  if (req.query.month) {
    const m = req.query.month; // "YYYY-MM"
    list = list.filter(
      (r) =>
        r.start_date.slice(0, 7) === m ||
        r.end_date.slice(0, 7) === m ||
        (r.start_date <= m + "-31" && r.end_date >= m + "-01"),
    );
  }

  res.json({
    ok: true,
    requests: list.map((r) => ({
      ...r,
      start_date_br: toDateBR(r.start_date),
      end_date_br: toDateBR(r.end_date),
    })),
  });
});

/**
 * GET /api/ferias/calendar?month=YYYY-MM
 * Retorna mapeamento dia→eventos para o mês pedido.
 */
app.get("/api/ferias/calendar", (req, res) => {
  const month = req.query.month || new Date().toISOString().slice(0, 7);
  const [year, mon] = month.split("-").map(Number);
  const daysInMonth = new Date(year, mon, 0).getDate();

  const data = loadFerias();
  const requests = (data.requests || []).filter((r) => r.status !== "expired");

  const calendar = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${month}-${String(d).padStart(2, "0")}`;
    const events = requests
      .filter((r) => r.start_date <= dateStr && r.end_date >= dateStr)
      .map((r) => ({
        id: r.id,
        user_id: r.user_id,
        name: r.name,
        matricula: r.matricula,
        status: r.status,
      }));
    if (events.length) calendar.push({ date: dateStr, events });
  }

  res.json({ ok: true, month, calendar });
});

/**
 * POST /api/ferias/request
 * Body: { user_id, name, matricula, start_date, days? }
 *   → matrícula 'E': 15 dias fixos
 *   → matrícula 'C': dias livres (body.days, 1–30)
 */
app.post("/api/ferias/request", (req, res) => {
  const {
    user_id,
    name,
    matricula,
    start_date: rawStart,
    days: daysRaw,
  } = req.body;

  if (!user_id || !name || !matricula || !rawStart)
    return res.status(400).json({
      ok: false,
      error: "Campos obrigatórios: user_id, name, matricula, start_date.",
    });

  const start_date = normalizeToISO(rawStart);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start_date))
    return res.status(400).json({
      ok: false,
      error: "start_date deve ser dd/MM/yyyy ou YYYY-MM-DD.",
    });

  const today = new Date().toISOString().slice(0, 10);
  if (start_date < today)
    return res.status(400).json({
      ok: false,
      error: "Não é possível solicitar férias em datas passadas.",
    });

  const mUp = matricula.toUpperCase();
  let days;
  if (mUp.includes("E")) {
    days = 15; // fixo
  } else if (mUp.includes("C")) {
    days = parseInt(daysRaw, 10);
    if (!days || days < 1 || days > 30)
      return res
        .status(400)
        .json({ ok: false, error: "Informe entre 1 e 30 dias." });
  } else {
    days = parseInt(daysRaw, 10) || 15;
  }

  const end_date = calcEndDate(start_date, days);
  const data = loadFerias();

  // Verificar conflitos
  const conflict = checkConflicts(
    matricula,
    start_date,
    end_date,
    data.requests,
    data.conflicts,
  );
  if (conflict) return res.status(409).json({ ok: false, ...conflict });

  const now = new Date().toISOString();
  const request = {
    id: uuidv4(),
    user_id,
    name,
    matricula,
    start_date,
    end_date,
    days,
    status: "pending",
    created_at: now,
    updated_at: now,
    approver_id: null,
    approver_comment: null,
    history: [{ action: "created", by: user_id, at: now, note: null }],
  };

  data.requests.push(request);
  saveFerias(data);

  wsBroadcast("ferias-new-request", {
    request,
    message: `Nova solicitação de férias: ${name} (${toDateBR(start_date)} → ${toDateBR(end_date)})`,
  });

  console.log(
    `[ferias] Nova solicitação: ${name} ${toDateBR(start_date)}→${toDateBR(end_date)} (${days}d)`,
  );
  res.json({ ok: true, request });
});

/**
 * POST /api/ferias/approve
 * Body: { request_id, approver_id, approver_perfil, action:'approve'|'reject', comment?, new_start?, new_end? }
 */
app.post("/api/ferias/approve", (req, res) => {
  const perfil = req.body.approver_perfil || req.headers["x-user-perfil"] || "";
  if (!["admin", "coordenador"].includes(perfil))
    return res
      .status(403)
      .json({ ok: false, error: "Permissão insuficiente." });

  const { request_id, approver_id, action, comment, new_start, new_end } =
    req.body;
  if (!request_id || !approver_id || !action)
    return res.status(400).json({
      ok: false,
      error: "request_id, approver_id e action são obrigatórios.",
    });
  if (!["approve", "reject"].includes(action))
    return res
      .status(400)
      .json({ ok: false, error: 'action deve ser "approve" ou "reject".' });

  const data = loadFerias();
  const idx = data.requests.findIndex((r) => r.id === request_id);
  if (idx === -1)
    return res
      .status(404)
      .json({ ok: false, error: "Solicitação não encontrada." });

  const r = data.requests[idx];
  if (!["pending", "approved"].includes(r.status))
    return res.status(400).json({
      ok: false,
      error: `Status atual "${r.status}" não permite esta ação.`,
    });

  const now = new Date().toISOString();

  if (action === "approve") {
    // Ajuste de período opcional durante aprovação
    if (new_start && new_end) {
      const nsISO = normalizeToISO(new_start);
      const neISO = normalizeToISO(new_end);
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(nsISO) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(neISO)
      )
        return res.status(400).json({
          ok: false,
          error: "new_start e new_end devem ser dd/MM/yyyy ou YYYY-MM-DD.",
        });
      const others = data.requests.filter((x) => x.id !== request_id);
      const conflict = checkConflicts(
        r.matricula,
        nsISO,
        neISO,
        others,
        data.conflicts,
      );
      if (conflict) return res.status(409).json({ ok: false, ...conflict });
      r.start_date = nsISO;
      r.end_date = neISO;
      r.days = Math.round((new Date(neISO) - new Date(nsISO)) / 86400000) + 1;
    }
    r.status = "approved";
  } else {
    r.status = "rejected";
  }

  r.approver_id = approver_id;
  r.approver_comment = comment || null;
  r.updated_at = now;
  r.history.push({ action, by: approver_id, at: now, note: comment || null });

  data.requests[idx] = r;
  saveFerias(data);

  wsBroadcast("ferias-status-update", {
    request: r,
    message:
      action === "approve"
        ? `Suas férias de ${toDateBR(r.start_date)} a ${toDateBR(r.end_date)} foram aprovadas!`
        : `Sua solicitação de férias foi rejeitada.${comment ? " Motivo: " + comment : ""}`,
  });

  console.log(`[ferias] ${action}: ${r.name} por ${approver_id}`);
  res.json({ ok: true, request: r });
});

/**
 * POST /api/ferias/edit
 * Body: { request_id, approver_id, approver_perfil, new_start, new_end, note? }
 * Permite editar período de qualquer solicitação não-expirada.
 */
app.post("/api/ferias/edit", (req, res) => {
  const perfil = req.body.approver_perfil || req.headers["x-user-perfil"] || "";
  if (!["admin", "coordenador"].includes(perfil))
    return res
      .status(403)
      .json({ ok: false, error: "Permissão insuficiente." });

  const {
    request_id,
    approver_id,
    new_start: rawStart,
    new_end: rawEnd,
    note,
  } = req.body;
  if (!request_id || !rawStart || !rawEnd)
    return res.status(400).json({
      ok: false,
      error: "request_id, new_start e new_end são obrigatórios.",
    });

  const new_start = normalizeToISO(rawStart);
  const new_end = normalizeToISO(rawEnd);

  const data = loadFerias();
  const idx = data.requests.findIndex((r) => r.id === request_id);
  if (idx === -1)
    return res
      .status(404)
      .json({ ok: false, error: "Solicitação não encontrada." });

  const r = data.requests[idx];
  const others = data.requests.filter((x) => x.id !== request_id);
  const conflict = checkConflicts(
    r.matricula,
    new_start,
    new_end,
    others,
    data.conflicts,
  );
  if (conflict) return res.status(409).json({ ok: false, ...conflict });

  const now = new Date().toISOString();
  const oldInfo = `${toDateBR(r.start_date)} a ${toDateBR(r.end_date)}`;
  const wasApproved = r.status === "approved";

  r.start_date = new_start;
  r.end_date = new_end;
  r.days = Math.round((new Date(new_end) - new Date(new_start)) / 86400000) + 1;
  r.updated_at = now;
  r.history.push({
    action: wasApproved ? "edited-approved" : "edited",
    by: approver_id || "unknown",
    at: now,
    note:
      note ||
      `Período alterado: ${oldInfo} → ${toDateBR(new_start)} a ${toDateBR(new_end)}`,
    old: { start_date: r.start_date, end_date: r.end_date },
    new: { start_date: new_start, end_date: new_end },
  });

  if (wasApproved) {
    console.log(
      `[ferias] ADMIN EDIT APPROVED: ${r.name} por ${approver_id} — ${oldInfo} → ${toDateBR(new_start)} a ${toDateBR(new_end)}`,
    );
  }

  data.requests[idx] = r;
  saveFerias(data);

  wsBroadcast("ferias-status-update", {
    request: r,
    message: `Período de férias ajustado para ${toDateBR(new_start)} a ${toDateBR(new_end)}.`,
  });

  res.json({ ok: true, request: r });
});

// ==========================================
// DAILY JOB — atualiza in_progress / expired
// ==========================================

function runDailyJob() {
  const today = new Date().toISOString().slice(0, 10);
  const data = loadFerias();
  let changed = false;

  (data.requests || []).forEach((r, i) => {
    if (["rejected", "expired"].includes(r.status)) return;

    const now = new Date().toISOString();

    if (r.status === "approved") {
      if (today >= r.start_date && today <= r.end_date) {
        data.requests[i].status = "in_progress";
        data.requests[i].updated_at = now;
        data.requests[i].history.push({
          action: "in_progress",
          by: "system",
          at: now,
          note: null,
        });
        wsBroadcast("ferias-status-update", {
          request: data.requests[i],
          message: `${r.name} entrou em período de férias.`,
        });
        changed = true;
      } else if (today > r.end_date) {
        data.requests[i].status = "expired";
        data.requests[i].updated_at = now;
        data.requests[i].history.push({
          action: "expired",
          by: "system",
          at: now,
          note: null,
        });
        changed = true;
      }
    } else if (r.status === "in_progress" && today > r.end_date) {
      data.requests[i].status = "expired";
      data.requests[i].updated_at = now;
      data.requests[i].history.push({
        action: "expired",
        by: "system",
        at: now,
        note: null,
      });
      changed = true;
    }
  });

  if (changed) {
    saveFerias(data);
    console.log("[ferias] daily job executado —", today);
  }
}

// Roda na inicialização e depois a cada hora
runDailyJob();
setInterval(runDailyJob, 60 * 60 * 1000);

// ==========================================
// TÉCNICOS E RESPONSÁVEIS
// ==========================================

/**
 * GET /api/technicians
 * Retorna lista de técnicos (perfil 'tecnico') para seleção de responsável.
 */
app.get("/api/technicians", (req, res) => {
  const usersData = loadJSON(USERS_JSON);
  if (!usersData?.users) return res.json({ ok: true, technicians: [] });

  const technicians = Object.entries(usersData.users)
    .filter(([, u]) => u.perfil === "tecnico")
    .map(([mat, u]) => ({ matricula: mat, nome: u.nome || mat }))
    .sort((a, b) => (a.nome || "").localeCompare(b.nome || ""));

  res.json({ ok: true, technicians });
});

/**
 * POST /api/process/:id/assign
 * Body: { responsavel: "E123456", user_perfil: "coordenador", user_id: "C057840" }
 * Atribui um técnico responsável ao processo.
 */
app.post("/api/process/:id/assign", (req, res) => {
  const perfil = req.body.user_perfil || req.headers["x-user-perfil"] || "";
  if (!["admin", "coordenador"].includes(perfil))
    return res.status(403).json({
      ok: false,
      error:
        "Permissão insuficiente. Apenas coordenadores e admins podem atribuir.",
    });

  const processId = req.params.id;
  const responsavel = req.body.responsavel || null;
  const userId = req.body.user_id || "unknown";

  if (!processId)
    return res
      .status(400)
      .json({ ok: false, error: "ID do processo é obrigatório." });

  // Gravar no statuses.json (campo extra: responsavel)
  const statuses = loadJSON(STATUSES_JSON) || {};
  if (!statuses[processId]) statuses[processId] = {};

  const old = statuses[processId].responsavel || null;
  statuses[processId].responsavel = responsavel;
  statuses[processId].responsavel_at = new Date().toISOString();
  statuses[processId].responsavel_by = userId;

  // Histórico de atribuição
  if (!statuses[processId].history) statuses[processId].history = [];
  statuses[processId].history.push({
    action: "assign",
    by: userId,
    at: new Date().toISOString(),
    old_responsavel: old,
    new_responsavel: responsavel,
  });

  writeFileWithRetry(STATUSES_JSON, JSON.stringify(statuses, null, 2));

  // Buscar nome do técnico
  const usersData = loadJSON(USERS_JSON);
  const techUser = usersData?.users?.[responsavel];
  const techNome = techUser?.nome || responsavel || "Não atribuído";

  console.log(
    `[assign] Processo ${processId} → ${responsavel} (${techNome}) por ${userId}`,
  );
  res.json({ ok: true, responsavel, nome: techNome });
});

// ==========================================
// BUSCA POR NOTA / PROCESSO
// ==========================================

app.get("/api/search", (req, res) => {
  const q = (req.query.q || "").trim();
  if (!q) return res.json({ ok: true, results: [] });

  try {
    const der = parseJSONData(JSON_DATA_DER, "DER");
    const fca = parseJSONData(JSON_DATA_FCA, "FCA");
    const outlook = parseJSONData(OUTLOOK_JSON, "OUTLOOK");
    const allRows = [...der.rows, ...fca.rows, ...outlook.rows];

    const qNorm = q.replace(/[^a-zA-Z0-9]/g, "").toLowerCase();

    const results = allRows
      .filter((r) => {
        const proc = (r.__process || r.Processo || "")
          .replace(/[^a-zA-Z0-9]/g, "")
          .toLowerCase();
        const ns = (r.NS || r.ns || "")
          .replace(/[^a-zA-Z0-9]/g, "")
          .toLowerCase();
        const nota = (r.num_nota || r.nota || "")
          .replace(/[^a-zA-Z0-9]/g, "")
          .toLowerCase();
        return (
          proc.includes(qNorm) || ns.includes(qNorm) || nota.includes(qNorm)
        );
      })
      .slice(0, 50);

    res.json({ ok: true, results });
  } catch (e) {
    console.error("Erro /api/search:", e);
    res.status(500).json({ ok: false, error: "Erro na busca." });
  }
});

// ==========================================
// FALLBACK SPA
// ==========================================

app.get("*", (req, res) => {
  res.sendFile(path.join(UI_DIR, "index.html"));
});

// ==========================================
// START — usar server (http.createServer) em vez de app.listen
// para que o WebSocket compartilhe a mesma porta
// ==========================================

server.listen(PORT, "0.0.0.0", () => {
  console.log("====================================");
  console.log("SERVIDOR INICIADO");
  console.log("Porta:", PORT);
  console.log("DATA_DIR:", DATA_DIR);
  console.log("DER JSON:", fs.existsSync(JSON_DATA_DER));
  console.log("FCA JSON:", fs.existsSync(JSON_DATA_FCA));
  console.log("OUTLOOK:", fs.existsSync(OUTLOOK_JSON));
  console.log("====================================");
});
