// =====================================================================
// der_scrapper.js  —  Scrapper: Portal DER MG (nova localização)
// Usa playwright-core.
//
// Exporta:  runScraperDER(dados, credentials, onProgress)
//
// dados esperados:
// {
//   objetivo, rodovia, municipio, sentido, pista_lado, largura,
//   posicao, tipo,
//   latitude, longitude, fuso, utm_e, utm_n,
//   // Caminhos de documentos categorizados (arrays de paths):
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
console.log(
  "[der_scrapper] PLAYWRIGHT_BROWSERS_PATH →",
  process.env.PLAYWRIGHT_BROWSERS_PATH,
);

const { chromium } = require("playwright-core");

const URL_LOGIN =
  "https://portal.der.mg.gov.br/portal-servicos-frontend/dynamic-menu/11";

// ── Mapeamento dos 9 tipos de documento do portal ────────────────────
// Portal pagina em 5 itens/pág.  radio aria-label = índice global.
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

function logLine(logs, msg) {
  console.log("[der_scrapper]", msg);
  logs.push(msg);
}

async function fillSafe(frame, selector, value, logs) {
  if (!value) return;
  try {
    await frame.waitForSelector(selector, { timeout: 6000 });
    await frame.fill(selector, String(value));
  } catch (e) {
    logLine(logs, `⚠ Seletor "${selector}" não encontrado: ${e.message}`);
  }
}

async function pressEnter(frame) {
  try {
    const kb = frame.keyboard || (frame.page && frame.page().keyboard);
    if (kb) await kb.press("Enter");
  } catch (_) {}
}

async function clicarProximo(frame, logs) {
  try {
    const btn = frame.locator("button:has-text('Próximo')").first();
    if ((await btn.count()) > 0) await btn.click();
    else logLine(logs, '⚠ Botão "Próximo" não encontrado.');
  } catch (e) {
    logLine(logs, `⚠ Erro ao clicar "Próximo": ${e.message}`);
  }
}

/** Retorna paths existentes para um tipo de doc */
function getDocFiles(dados, docKey) {
  return (dados[`${docKey}_paths`] || []).filter((p) => p && fs.existsSync(p));
}

/** Navega para a página desejada na tabela MUI de documentos */
async function goToDocPage(frame, target, current, logs) {
  if (target === current) return current;
  try {
    const btn = frame.locator(`button[aria-label='Go to page ${target}']`);
    if ((await btn.count()) > 0) {
      await btn.click();
      await frame.waitForTimeout(1200);
      logLine(logs, `Navegou para página ${target} de documentos.`);
      return target;
    }
  } catch (e) {
    logLine(logs, `⚠ Erro ao navegar para pág. ${target}: ${e.message}`);
  }
  return current;
}

/** Seleciona radio de um tipo de documento, faz upload dos arquivos */
async function uploadForDocType(frame, docType, filePaths, logs) {
  if (!filePaths.length) return;

  logLine(logs, `📎 ${docType.label}: ${filePaths.length} arquivo(s)`);

  try {
    // 1) Selecionar radio button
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
      logLine(logs, `  ⚠ Radio não encontrado para "${docType.label}".`);
      return;
    }

    await frame.waitForTimeout(300);

    // 2) Upload dos arquivos
    for (const fp of filePaths) {
      try {
        const input = frame
          .locator("label:has-text('Selecionar Arquivo') input[type='file']")
          .first();
        if ((await input.count()) === 0) {
          logLine(
            logs,
            `  ⚠ Input de upload não encontrado para "${docType.label}".`,
          );
          continue;
        }
        await input.setInputFiles(fp);
        await frame.waitForTimeout(300);
        logLine(logs, `  ✔ ${path.basename(fp)}`);
      } catch (e) {
        logLine(logs, `  ⚠ Falha: ${path.basename(fp)}: ${e.message}`);
      }
    }

    // 3) Confirmar upload deste tipo
  } catch (e) {
    logLine(logs, `⚠ Erro em "${docType.label}": ${e.message}`);
  }
}

// =====================================================================
// FUNÇÃO PRINCIPAL
// =====================================================================

async function runScraperDER(dados, credentials, onProgress) {
  const logs = [];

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

  const TOTAL = 8;
  let step = 0;
  const prog = (msg) => {
    step++;
    logLine(logs, `[${step}/${TOTAL}] ${msg}`);
    if (typeof onProgress === "function")
      onProgress({ step, total: TOTAL, message: msg });
  };

  const browser = await chromium.launch({
    channel: "msedge",
    headless: false,
    args: ["--start-maximized"],
  });
  const context = await browser.newContext({
    viewport: null,
  });
  const page = await context.newPage();

  try {
    // ── PASSO 1 — Login ──────────────────────────────────────────
    prog("Abrindo portal DER…");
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
    logLine(logs, "Login realizado.");

    // ── PASSO 2 — Dashboard / iframe ─────────────────────────────
    prog("Navegando para Dashboard…");
    await page.click("//a[.//span[text()='Dashboard da Faixa de Domínio']]");

    let frame = page;
    try {
      const iframeEl = await page.waitForSelector("iframe", { timeout: 8000 });
      if (iframeEl) {
        frame = await iframeEl.contentFrame();
        logLine(logs, "Iframe detectado.");
      }
    } catch (_) {
      logLine(logs, "Sem iframe — usando página principal.");
    }

    // ── PASSO 3 — Abrir formulário ──────────────────────────────
    prog("Abrindo formulário de nova solicitação…");
    try {
      await frame
        .locator("button:has(svg[data-testid='AddIcon'])")
        .first()
        .click({ timeout: 8000 });
    } catch (e) {
      throw new Error(`Não foi possível abrir o formulário: ${e.message}`);
    }

    // ── PASSO 4 — Dados Cadastrais (fixos) ──────────────────────
    prog("Preenchendo dados cadastrais…");
    await fillSafe(
      frame,
      "#nmContato",
      "Vanessa Aparecida Coelho Andrade",
      logs,
    );
    await fillSafe(frame, "#nuCelularContato", "31999682609", logs);
    await clicarProximo(frame, logs);

    // ── PASSO 5 — Dados da Solicitação ──────────────────────────
    prog("Preenchendo dados da solicitação…");
    try {
      await frame.locator("button[aria-label='Open']").click({ timeout: 6000 });
      await frame.locator("//ul//li[26]").first().click({ timeout: 6000 });
    } catch (e) {
      logLine(logs, `⚠ Dropdown tipo de solicitação: ${e.message}`);
    }
    await fillSafe(frame, "#deObjetivo", dados.objetivo, logs);
    await clicarProximo(frame, logs);

    // ── PASSO 6 — Localização + Coordenadas ─────────────────────
    prog("Preenchendo localização e coordenadas…");

    try {
      await frame
        .locator("button:has-text('Nova Localização')")
        .first()
        .click({ timeout: 6000 });
    } catch (e) {
      logLine(logs, `⚠ "Nova Localização": ${e.message}`);
    }
    await page.waitForTimeout(500);

    await fillSafe(frame, "#cdSentido", dados.sentido, logs);
    await pressEnter(frame);
    await page.waitForTimeout(500);

    try {
      await frame
        .locator("button:has-text('Coordenadas')")
        .first()
        .click({ timeout: 6000 });
    } catch (e) {
      logLine(logs, `⚠ "Coordenadas": ${e.message}`);
    }

    await fillSafe(frame, "#y", String(dados.latitude).replace(".", ","), logs);
    await fillSafe(
      frame,
      "#x",
      String(dados.longitude).replace(".", ","),
      logs,
    );
    logLine(
      logs,
      `Coordenadas: Lat ${dados.latitude} | Lon ${dados.longitude}`,
    );
    await frame.locator("body").click();

    const btnAdicionar = frame.locator("button:has-text('Adicionar')");
    while (!(await btnAdicionar.isEnabled())) await frame.waitForTimeout(6000);
    await btnAdicionar.click();

    const btnConfirmar = frame.locator("button:has-text('Confirmar')");
    while (!(await btnConfirmar.isEnabled())) await frame.waitForTimeout(60000);
    await btnConfirmar.click();
    await page.waitForTimeout(1000);

    // KM Final = KM Inicial + 0.001
    const kmInicial = await frame.locator("#vlKmInicial").inputValue();
    const kmInicialNum = parseFloat(kmInicial.replace(",", "."));
    const kmFinalStr = (kmInicialNum + 0.001).toFixed(3).replace(".", ",");
    await page.waitForTimeout(500);
    await fillSafe(frame, "#vlKmFinal", kmFinalStr, logs);

    await fillSafe(frame, "#flLadoPista", dados.pista_lado || "Centro", logs);
    await pressEnter(frame);
    await fillSafe(frame, "#cdMunicipio", dados.municipio, logs);
    await pressEnter(frame);
    await fillSafe(frame, "#vlLargura", dados.largura || "15", logs);
    await fillSafe(frame, "#cdPosicao", dados.posicao || "", logs);
    await pressEnter(frame);
    await fillSafe(frame, "#flAereaSubterranea", dados.tipo, logs);
    await pressEnter(frame);
    await fillSafe(frame, "#dePontoNotavel", dados.observacao || "", logs);

    const btnSalvar = frame.locator("button:has-text('Salvar')");
    while (!(await btnSalvar.isEnabled())) await frame.waitForTimeout(6000);
    await btnSalvar.click();

    await clicarProximo(frame, logs);
    await page.waitForTimeout(500);

    // Selecionar responsável
    const rowResp = frame.locator(
      "tr:has-text('VANESSA APARECIDA COELHO ANDRADE')",
    );
    await rowResp.locator("input[type='checkbox']").check();
    await clicarProximo(frame, logs);
    await page.waitForTimeout(500);

    // Abrir seção Documentos
    await frame.locator("button:has-text('Documentos')").click();
    await page.waitForTimeout(1200);

    // ── PASSO 7 — Upload de documentos (9 tipos, 2 páginas) ─────
    prog("Enviando documentos…");

    const docsToUpload = DOC_TYPES.map((dt) => ({
      ...dt,
      files: getDocFiles(dados, dt.key),
    })).filter((dt) => dt.files.length > 0);

    const totalFiles = docsToUpload.reduce((s, d) => s + d.files.length, 0);
    logLine(
      logs,
      `${docsToUpload.length} tipo(s) de documento, ${totalFiles} arquivo(s) total.`,
    );

    let curPage = 1;
    for (const doc of docsToUpload) {
      curPage = await goToDocPage(frame, doc.page, curPage, logs);
      await uploadForDocType(frame, doc, doc.files, logs);
      await page.waitForTimeout(600);
    }

    // Confirmar final
    try {
      const btnConf = frame.locator("button:has-text('Confirmar')");
      if ((await btnConf.count()) > 0 && (await btnConf.isEnabled())) {
        await btnConf.click();
        await page.waitForTimeout(2000);
      }
    } catch (_) {}

    await page.waitForTimeout(500000000000000000);

    // ── PASSO 8 — Finalizar ─────────────────────────────────────
    prog("Finalizando protocolo…");

    const ok = await frame
      .locator("button:has-text('Enviar Solicitação')")
      .click();
    await page.waitForTimeout(1200);

    if (ok)
      logLine(
        logs,
        `✔ Protocolo finalizado — ${dados.rodovia} / ${dados.municipio}`,
      );

    prog("Coletando número do processo…");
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

    logLine(logs, `✔ Processo gerado com sucesso — ${numeroProcesso.trim(), descricao.trim()}`);

    return {
      success: true,
      message: `Protocolo enviado para ${dados.rodovia} em ${dados.municipio}.`,
      logs,
    };
  } catch (error) {
    logLine(logs, `[ERRO FATAL] ${error.message}`);
    return { success: false, error: error.message, logs };
  } finally {
    await browser.close();
  }
}

module.exports = { runScraperDER };
