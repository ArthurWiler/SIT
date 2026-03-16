// =====================================================================
// scrapper_longitudinal.js  —  Scrapper: Portal DER MG (Ocupação Longitudinal)
// Usa playwright-core.
//
// ALTERAÇÕES v2:
//   • Rodovia e município removidos — preenchidos automaticamente pelo portal
//   • Captura automática de erros Toastify
//   • Logs estruturados com timestamp, etapa e nível
//
// Exporta:  runScraperLongitudinal(dados, credentials, onProgress, jobId)
//
// dados esperados:
// {
//   objetivo,
//   sentido: "Ocupação Longitudinal" (fixo),
//   pista_lado, largura, posicao, tipo,
//   km_inicial, km_final,
//   coordenada_a: { latitude, longitude, fuso, utm_e, utm_n },
//   coordenada_b: { latitude, longitude, fuso, utm_e, utm_n },
//   art_paths, cnpj_paths, contrato_paths, cronograma_paths,
//   identificacao_paths, estatuto_paths, sinalizacao_paths,
//   requerimento_paths, ocupacao_paths,
//   matricula
// }
// credentials: { email, password }
// =====================================================================

"use strict";

const path = require("path");
const fs = require("fs");

// ── Logger persistente (estruturado) ──────────────────────────────────
function createLogger(jobId) {
  const logDir = path.join(__dirname, "logs");
  if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
  const logFile = jobId ? path.join(logDir, `${jobId}.log`) : null;

  return function logLine(logs, msg, level = "INFO", etapa = "SCRAPPER") {
    const ts = new Date().toISOString();
    const line = `[${ts}] [${etapa}] [${level}] ${msg}`;
    console.log(`[scrapper_longitudinal] ${line}`);
    if (logFile) {
      try {
        fs.appendFileSync(logFile, line + "\n");
      } catch (_) {}
    }
    logs.push(line);
  };
}

// ── Resolução do caminho do browser ──────────────────────────────────
function resolveBrowsersPath() {
  if (process.env.PLAYWRIGHT_BROWSERS_PATH)
    return process.env.PLAYWRIGHT_BROWSERS_PATH;
  try {
    const electron = require("electron");
    if (electron && electron.app && electron.app.isPackaged)
      return path.join(process.resourcesPath, "browsers");
  } catch (_) {}
  return path.resolve(__dirname, "browsers");
}

process.env.PLAYWRIGHT_BROWSERS_PATH = resolveBrowsersPath();

const { chromium } = require("playwright-core");

const URL_LOGIN =
  "https://portal.der.mg.gov.br/portal-servicos-frontend/dynamic-menu/11";

// ── Mapeamento dos 9 tipos de documento do portal ────────────────────
const DOC_TYPES = [
  { key: "art", label: "ART", page: 1, radio: "0" },
  { key: "cnpj", label: "Cartão do CNPJ", page: 1, radio: "1" },
  {
    key: "contrato",
    label: "Contrato social (no caso de empresa)",
    page: 1,
    radio: "2",
  },
  {
    key: "cronograma",
    label: "Cronograma físico de implantação",
    page: 1,
    radio: "3",
  },
  {
    key: "identificacao",
    label: "Documento de Identificação do Responsável com foto",
    page: 1,
    radio: "4",
  },
  { key: "estatuto", label: "Estatuto Social da empresa", page: 2, radio: "5" },
  {
    key: "sinalizacao",
    label: "Projeto de Sinalização de Obra",
    page: 2,
    radio: "6",
  },
  { key: "requerimento", label: "Requerimento Assinado", page: 2, radio: "7" },
  { key: "ocupacao", label: "Projeto de Ocupação", page: 2, radio: "8" },
];

// ── Helpers ───────────────────────────────────────────────────────────

async function fillSafe(
  frame,
  selector,
  value,
  logFn,
  logs,
  etapa = "FORMULÁRIO",
) {
  if (!value) return;
  try {
    await frame.waitForSelector(selector, { timeout: 6000 });
    await frame.fill(selector, String(value));
  } catch (e) {
    logFn(
      logs,
      `Seletor "${selector}" não encontrado: ${e.message}`,
      "WARN",
      etapa,
    );
  }
}

async function pressEnter(frame) {
  try {
    const kb = frame.keyboard || (frame.page && frame.page().keyboard);
    if (kb) await kb.press("Enter");
  } catch (_) {}
}

async function clicarProximo(frame, logFn, logs) {
  try {
    const btn = frame.locator("button:has-text('Próximo')").first();
    if ((await btn.count()) > 0) await btn.click();
    else logFn(logs, 'Botão "Próximo" não encontrado.', "WARN", "NAVEGAÇÃO");
  } catch (e) {
    logFn(logs, `Erro ao clicar "Próximo": ${e.message}`, "WARN", "NAVEGAÇÃO");
  }
}

function getDocFiles(dados, docKey) {
  return (dados[`${docKey}_paths`] || []).filter((p) => p && fs.existsSync(p));
}

async function goToDocPage(frame, target, current, logFn, logs) {
  if (target === current) return current;
  try {
    const btn = frame.locator(`button[aria-label='Go to page ${target}']`);
    if ((await btn.count()) > 0) {
      await btn.click();
      await frame.waitForTimeout(1200);
      logFn(
        logs,
        `Navegou para página ${target} de documentos.`,
        "INFO",
        "DOCUMENTOS",
      );
      return target;
    }
  } catch (e) {
    logFn(
      logs,
      `Erro ao navegar para pág. ${target}: ${e.message}`,
      "WARN",
      "DOCUMENTOS",
    );
  }
  return current;
}

async function uploadForDocType(frame, docType, filePaths, logFn, logs) {
  if (!filePaths.length) return;

  logFn(
    logs,
    `📎 ${docType.label}: ${filePaths.length} arquivo(s)`,
    "INFO",
    "DOCUMENTOS",
  );

  try {
    let selected = false;
    const radioByLabel = frame.locator(
      `input[type='radio'][aria-label='${docType.radio}']`,
    );
    if ((await radioByLabel.count()) > 0) {
      await radioByLabel.check();
      selected = true;
    } else {
      const row = frame.locator(`tr:has-text('${docType.label}')`);
      const radio = row.locator("input[type='radio']");
      if ((await radio.count()) > 0) {
        await radio.check();
        selected = true;
      }
    }

    if (!selected) {
      logFn(
        logs,
        `Radio não encontrado para "${docType.label}".`,
        "WARN",
        "DOCUMENTOS",
      );
      return;
    }

    await frame.waitForTimeout(300);

    for (const fp of filePaths) {
      try {
        const input = frame
          .locator("label:has-text('Selecionar Arquivo') input[type='file']")
          .first();
        if ((await input.count()) === 0) {
          logFn(
            logs,
            `Input de upload não encontrado para "${docType.label}".`,
            "WARN",
            "DOCUMENTOS",
          );
          continue;
        }
        await input.setInputFiles(fp);
        await frame.waitForTimeout(300);
        logFn(logs, `✔ Upload: ${path.basename(fp)}`, "INFO", "DOCUMENTOS");
      } catch (e) {
        logFn(
          logs,
          `Falha upload ${path.basename(fp)}: ${e.message}`,
          "WARN",
          "DOCUMENTOS",
        );
      }
    }
  } catch (e) {
    logFn(
      logs,
      `Erro em "${docType.label}": ${e.message}`,
      "ERROR",
      "DOCUMENTOS",
    );
  }
}

/**
 * Captura mensagens Toastify exibidas no portal DER.
 * @returns {Object} { hasError: boolean, messages: string[] }
 */
async function captureToastify(frame, logFn, logs, etapa = "VALIDAÇÃO") {
  const result = { hasError: false, messages: [] };
  try {
    await frame.waitForTimeout(800);
    const toasts = frame.locator(".Toastify__toast");
    const count = await toasts.count();
    if (count === 0) return result;

    for (let i = 0; i < count; i++) {
      try {
        const toast = toasts.nth(i);
        const text = (
          await toast.locator(".Toastify__toast-body").innerText()
        ).trim();
        if (!text) continue;

        const classes = (await toast.getAttribute("class")) || "";
        let prefix = "ALERTA_SITE";
        if (
          classes.includes("toast--error") ||
          classes.includes("toast--default")
        ) {
          prefix = "ERRO_SITE";
          result.hasError = true;
        } else if (classes.includes("toast--warning")) {
          prefix = "ALERTA_SITE";
        } else if (classes.includes("toast--success")) {
          prefix = "SUCESSO_SITE";
        }

        const tipoTexto =
          prefix === "ERRO_SITE"
            ? "erro"
            : prefix === "ALERTA_SITE"
              ? "aviso"
              : "sucesso";
        logFn(logs, `"${text}"`, prefix, etapa);
        result.messages.push(text);
      } catch (_) {}
    }
  } catch (_) {}
  return result;
}

// =====================================================================
// FUNÇÃO PRINCIPAL
// =====================================================================

async function runScraperLongitudinal(dados, credentials, onProgress, jobId) {
  const logFn = createLogger(jobId);
  const logs = [];

  logFn(logs, "Iniciando protocolo longitudinal", "INFO", "SCRAPPER");

  if (!credentials?.email || !credentials?.password)
    return { success: false, error: "Credenciais inválidas.", logs };
  if (credentials.password.length < 6)
    return {
      success: false,
      error: "Senha muito curta (mínimo 6 caracteres).",
      logs,
    };
  if (!dados.latitude || !dados.longitude)
    return {
      success: false,
      error: "Coordenadas (lat/lon) não informadas.",
      logs,
    };

  const TOTAL = 26;
  let step = 0;
  const prog = (msg, etapa = "SCRAPPER") => {
    step++;
    logFn(logs, `[${step}/${TOTAL}] ${msg}`, "INFO", etapa);
    if (typeof onProgress === "function")
      onProgress({ step, total: TOTAL, message: msg });
  };

  const browser = await chromium.launch({
    channel: "msedge",
    headless: false,
    args: ["--start-maximized"],
  });
  const context = await browser.newContext({ viewport: null });
  const page = await context.newPage();

  try {
    // ── PASSO 1 — Login
    prog("Abrindo portal DER…", "LOGIN");
    await page.goto(URL_LOGIN, {
      waitUntil: "domcontentloaded",
      timeout: 60000,
    });
    await page.waitForSelector("#identificacao", { timeout: 15000 });
    await page.fill("#identificacao", credentials.email.trim());
    await page.waitForSelector("#senha", { timeout: 15000 });
    await page.fill("#senha", credentials.password);
    await page.waitForTimeout(2000);
    await page.click("//button[.//span[text()='Entrar']]");
    await page.waitForTimeout(2000);
    await page.waitForSelector(
      "//a[.//span[text()='Dashboard da Faixa de Domínio']]",
      { timeout: 20000 },
    );
    logFn(logs, "Login realizado com sucesso.", "INFO", "LOGIN");
    await captureToastify(page, logFn, logs, "LOGIN");

    // ── PASSO 2 — Dashboard / iframe
    prog("Navegando para Dashboard…", "NAVEGAÇÃO");
    await page.click("//a[.//span[text()='Dashboard da Faixa de Domínio']]");

    let frame = page;
    try {
      const iframeEl = await page.waitForSelector("iframe", { timeout: 8000 });
      if (iframeEl) {
        frame = await iframeEl.contentFrame();
        logFn(logs, "Iframe detectado.", "INFO", "NAVEGAÇÃO");
      }
    } catch (_) {
      logFn(logs, "Sem iframe — usando página principal.", "INFO", "NAVEGAÇÃO");
    }

    // ── PASSO 3 — Abrir formulário
    prog("Abrindo formulário de nova solicitação…", "FORMULÁRIO");
    try {
      await frame
        .locator("button:has(svg[data-testid='AddIcon'])")
        .first()
        .click({ timeout: 8000 });
    } catch (e) {
      throw new Error(`Não foi possível abrir o formulário: ${e.message}`);
    }

    // ── PASSO 4 — Dados Cadastrais (fixos)
    prog("Preenchendo dados cadastrais…", "FORMULÁRIO");
    await fillSafe(
      frame,
      "#nmContato",
      "Vanessa Aparecida Coelho Andrade",
      logFn,
      logs,
      "FORMULÁRIO",
    );
    await fillSafe(
      frame,
      "#nuCelularContato",
      "31999682609",
      logFn,
      logs,
      "FORMULÁRIO",
    );
    await clicarProximo(frame, logFn, logs);

    // ── PASSO 5 — Dados da Solicitação
    prog("Preenchendo dados da solicitação…", "FORMULÁRIO");
    try {
      await frame.locator("button[aria-label='Open']").click({ timeout: 6000 });
      await frame.locator("//ul//li[26]").first().click({ timeout: 6000 });
    } catch (e) {
      logFn(
        logs,
        `Dropdown tipo de solicitação: ${e.message}`,
        "WARN",
        "FORMULÁRIO",
      );
    }
    await fillSafe(
      frame,
      "#deObjetivo",
      dados.objetivo,
      logFn,
      logs,
      "FORMULÁRIO",
    );
    await clicarProximo(frame, logFn, logs);

    // ── PASSO 6 — Localização + Coordenadas
    prog("Preenchendo localização e coordenadas…", "LOCALIZAÇÃO");
    logFn(logs, "Criando nova localização", "INFO", "LOCALIZAÇÃO");
    try {
      await frame
        .locator("button:has-text('Nova Localização')")
        .first()
        .click({ timeout: 6000 });
    } catch (e) {
      logFn(logs, `"Nova Localização": ${e.message}`, "WARN", "LOCALIZAÇÃO");
    }
    await page.waitForTimeout(500);

    try {
      await frame
        .locator("button:has-text('Coordenadas')")
        .first()
        .click({ timeout: 6000 });
    } catch (e) {
      logFn(logs, `"Coordenadas": ${e.message}`, "WARN", "LOCALIZAÇÃO");
    }

    await fillSafe(
      frame,
      "#y",
      String(dados.latitude).replace(".", ","),
      logFn,
      logs,
      "LOCALIZAÇÃO",
    );
    await fillSafe(
      frame,
      "#x",
      String(dados.longitude).replace(".", ","),
      logFn,
      logs,
      "LOCALIZAÇÃO",
    );

    prog(
      `Coord A — Lat: ${dados.latitude} | Lon: ${dados.longitude}`,
      "LOCALIZAÇÃO",
    );
    await frame.locator("body").click();

    const btnAdicionar = frame.locator("button:has-text('Adicionar')");
    while (!(await btnAdicionar.isEnabled())) await frame.waitForTimeout(6000);
    await btnAdicionar.click();

    prog(
      `Coord B — Lat: ${dados.coordenada_b.latitude} | Lon: ${dados.coordenada_b.longitude}`,
      "LOCALIZAÇÃO",
    );

    await fillSafe(
      frame,
      "#y",
      String(dados.coordenada_b.latitude).replace(".", ","),
      logFn,
      logs,
      "LOCALIZAÇÃO",
    );
    await fillSafe(
      frame,
      "#x",
      String(dados.coordenada_b.longitude).replace(".", ","),
      logFn,
      logs,
      "LOCALIZAÇÃO",
    );
    await frame.locator("body").click();

    while (!(await btnAdicionar.isEnabled())) await frame.waitForTimeout(6000);
    await btnAdicionar.click();

    prog("Aguardando carregamento da página", "LOCALIZAÇÃO");

    const btnConfirmar = frame.locator("button:has-text('Confirmar')");
    while (!(await btnConfirmar.isEnabled())) await frame.waitForTimeout(60000);
    await btnConfirmar.click();

    await captureToastify(frame, logFn, logs, "LOCALIZAÇÃO");

    // ── Validação de KM
    logFn(logs, "Checando dados do projeto (KM)", "INFO", "VALIDAÇÃO");

    const kmInicial = await frame.locator("#vlKmInicial").inputValue();
    const kmInicialNum = parseFloat(kmInicial.replace(",", "."));
    const kmFinalStr = await frame.locator("#vlKmFinal").inputValue();
    const kmFinalNum = parseFloat(kmFinalStr.replace(",", "."));

    if (dados.km_final != kmFinalNum) {
      logFn(
        logs,
        `KM final divergente — Projeto: ${dados.km_final} | DER: ${kmFinalNum}`,
        "ERROR",
        "VALIDAÇÃO",
      );
      await browser.close();
      return {
        success: false,
        message: "Divergência no km final. Protocolo não enviado.",
        logs,
      };
    } else if (dados.km_inicial != kmInicialNum) {
      logFn(
        logs,
        `KM inicial divergente — Projeto: ${dados.km_inicial} | DER: ${kmInicialNum}`,
        "ERROR",
        "VALIDAÇÃO",
      );
      await browser.close();
      return {
        success: false,
        message: "Divergência no km inicial. Protocolo não enviado.",
        logs,
      };
    } else {
      logFn(
        logs,
        `✔ KM conforme — Inicial: ${kmInicialNum} | Final: ${kmFinalNum}`,
        "INFO",
        "VALIDAÇÃO",
      );
    }

    await fillSafe(
      frame,
      "#flLadoPista",
      dados.pista_lado || "Selecione...",
      logFn,
      logs,
      "FORMULÁRIO",
    );

    prog("Preenchendo dados restantes da simulação", "FORMULÁRIO");

    await pressEnter(frame);
    await frame.click("#cdMunicipio");
    await frame.click("#cdMunicipio-option-0");
    await pressEnter(frame);
    await fillSafe(
      frame,
      "#vlLargura",
      dados.largura || "15",
      logFn,
      logs,
      "FORMULÁRIO",
    );
    await fillSafe(
      frame,
      "#cdPosicao",
      dados.posicao || "",
      logFn,
      logs,
      "FORMULÁRIO",
    );
    await pressEnter(frame);
    await fillSafe(
      frame,
      "#flAereaSubterranea",
      dados.tipo,
      logFn,
      logs,
      "FORMULÁRIO",
    );
    await pressEnter(frame);
    await fillSafe(
      frame,
      "#dePontoNotavel",
      dados.observacao || "",
      logFn,
      logs,
      "FORMULÁRIO",
    );

    await captureToastify(frame, logFn, logs, "FORMULÁRIO");

    prog("Salvando solicitação", "FORMULÁRIO");

    const btnSalvar = frame.locator("button:has-text('Salvar')");
    while (!(await btnSalvar.isEnabled())) await frame.waitForTimeout(6000);
    await btnSalvar.click();

    await captureToastify(frame, logFn, logs, "SALVAR");

    await clicarProximo(frame, logFn, logs);
    await page.waitForTimeout(500);

    const rowResp = frame.locator(
      "tr:has-text('VANESSA APARECIDA COELHO ANDRADE')",
    );
    await rowResp.locator("input[type='checkbox']").check();
    await clicarProximo(frame, logFn, logs);
    await page.waitForTimeout(500);

    await frame.locator("button:has-text('Documentos')").click();
    await page.waitForTimeout(1200);

    // ── PASSO 7 — Upload de documentos
    prog("Enviando documentos…", "DOCUMENTOS");

    const docsToUpload = DOC_TYPES.map((dt) => ({
      ...dt,
      files: getDocFiles(dados, dt.key),
    })).filter((dt) => dt.files.length > 0);

    const totalFiles = docsToUpload.reduce((s, d) => s + d.files.length, 0);
    logFn(
      logs,
      `${docsToUpload.length} tipo(s) de documento, ${totalFiles} arquivo(s) total.`,
      "INFO",
      "DOCUMENTOS",
    );

    let curPage = 1;
    for (const doc of docsToUpload) {
      curPage = await goToDocPage(frame, doc.page, curPage, logFn, logs);
      await uploadForDocType(frame, doc, doc.files, logFn, logs);
      await page.waitForTimeout(600);
    }

    try {
      const btnConf = frame.locator("button:has-text('Confirmar')");
      if ((await btnConf.count()) > 0 && (await btnConf.isEnabled())) {
        await btnConf.click();
        await page.waitForTimeout(2000);
      }
    } catch (_) {}

    await captureToastify(frame, logFn, logs, "DOCUMENTOS");

    // ── PASSO 8 — Finalizar
    prog("Finalizando protocolo…", "FINALIZAÇÃO");
    await frame.locator("button:has-text('Enviar Solicitação')").click();
    await page.waitForTimeout(1200);

    await captureToastify(frame, logFn, logs, "FINALIZAÇÃO");

    logFn(logs, "✔ Protocolo longitudinal finalizado.", "INFO", "FINALIZAÇÃO");

    prog("Coletando número do processo…", "FINALIZAÇÃO");
    await frame
      .locator("button:has-text('E-MAIL ENVIADOS E RECEBIDOS')")
      .click();

    const numeroProcesso = await frame
      .locator("tr:has-text('Número do Processo')")
      .locator("td")
      .nth(1)
      .textContent();
    const descricao = await frame
      .locator("tr:has-text('Descrição Resumida') td:nth-child(2)")
      .textContent();

    logFn(
      logs,
      `✔ Processo gerado — ${(numeroProcesso || "").trim()} | ${(descricao || "").trim()}`,
      "INFO",
      "FINALIZAÇÃO",
    );

    return {
      success: true,
      message: `Protocolo longitudinal enviado. Processo: ${(numeroProcesso || "").trim()}`,
      logs,
    };
  } catch (error) {
    logFn(logs, `[ERRO FATAL] ${error.message}`, "ERROR", "SCRAPPER");
    return { success: false, error: error.message, logs };
  } finally {
    await browser.close();
  }
}

module.exports = { runScraperLongitudinal };
