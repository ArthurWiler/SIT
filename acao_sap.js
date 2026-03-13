// =====================================================================
// acao_sap.js  —  Scrapper: SAP Fiori — Modificar Nota de Serviço
// Usa playwright-core + channel msedge (herda VPN/proxy corporativo).
//
// Exporta: runScraper(rows, credentials, onProgress)
//
// rows[] esperado:
// {
//   nota, medida, matricula, acao, respTec, mop,
//   contrato, codContratada, inicioPrevisto, duracao,
//   terminoPrevisto, terminoReal, percentualExecutado, observacao
// }
// credentials: { email, password }
// =====================================================================

"use strict";

const { chromium } = require("playwright-core");

const URL_SAP =
  "https://prd.sap.cemig.com.br/sap/bc/ui2/flp?sap-client=100#Shell-home";

// ── Helpers ───────────────────────────────────────────────────────────

function logLine(logs, msg) {
  console.log("[acao_sap]", msg);
  logs.push(msg);
}

async function fillSafe(page, selector, value, logs) {
  if (!value) return;
  try {
    await page.waitForSelector(selector, { timeout: 8000 });
    await page.fill(selector, String(value));
  } catch (e) {
    logLine(logs, `⚠ Seletor "${selector}" não encontrado: ${e.message}`);
  }
}

// =====================================================================
// FUNÇÃO PRINCIPAL
// =====================================================================

async function runScraper(rows, credentials, onProgress) {
  const logs = [];

  if (!credentials?.email || !credentials?.password)
    return { success: false, error: "Credenciais inválidas.", logs };

  const email = credentials.email.trim();
  const password = credentials.password;

  if (!email || password.length < 6)
    return { success: false, error: "Email ou senha inválidos.", logs };

  if (!rows || rows.length === 0)
    return { success: false, error: "Nenhuma linha para processar.", logs };

  const TOTAL_STEPS = 3 + rows.length; // login (3 passos) + 1 por linha
  let step = 0;
  const prog = (msg) => {
    step++;
    logLine(logs, `[${step}/${TOTAL_STEPS}] ${msg}`);
    if (typeof onProgress === "function")
      onProgress({ step, total: TOTAL_STEPS, message: msg });
  };

  const browser = await chromium.launch({
    channel: "msedge",   // usa o Edge instalado → herda VPN/proxy corporativo
    headless: false,
    args: ["--start-maximized"],
  });
  const context = await browser.newContext({ viewport: null });
  const page = await context.newPage();

  try {
    // ── PASSO 1 — Navegar para o SAP ─────────────────────────────
    prog("Abrindo portal SAP…");
    await page.goto(URL_SAP, { waitUntil: "domcontentloaded", timeout: 30000 });

    // ── PASSO 2 — Login Microsoft (SSO) ──────────────────────────
    prog("Realizando login…");

    await page.waitForSelector("#i0116", { timeout: 15000 });
    await page.fill("#i0116", email);
    await page.click("#idSIButton9");
    await page.waitForTimeout(2000);

    await page.waitForSelector("#i0118", { timeout: 10000 });
    await page.fill("#i0118", password);
    await page.click("#idSIButton9");
    await page.waitForTimeout(2000);

    // "Permanecer conectado?" → Não
    try {
      await page.waitForSelector("#idBtn_Back", { timeout: 5000 });
      await page.click("#idBtn_Back");
      await page.waitForTimeout(2000);
    } catch {
      logLine(logs, 'Prompt "Permanecer conectado" não apareceu, continuando…');
    }

    logLine(logs, "Login realizado.");

    // ── PASSO 3 — Navegar até "Modificar Nota de Serviço" ────────
    prog("Abrindo tile Modificar Nota de Serviço…");

    await page.waitForSelector("#sf", { timeout: 20000 });
    await page.click("#sf");
    await page.waitForTimeout(1000);

    await page.waitForSelector("#searchFieldInShell-input-inner", { timeout: 5000 });
    await page.fill("#searchFieldInShell-input-inner", "Modificar nota de serviço");
    await page.waitForTimeout(1000);

    await page.waitForSelector("#__tile18", { timeout: 8000 });
    await page.click("#__tile18");
    await page.waitForTimeout(3000);

    // ── LINHAS DA PLANILHA ────────────────────────────────────────
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      prog(`Processando nota ${row.nota || i + 1} (${i + 1}/${rows.length})…`);

      try {
        // Campo: número da nota
        await page.waitForSelector("#M0\\:46\\:\\:\\:2\\:22", { timeout: 10000 });
        await page.fill("#M0\\:46\\:\\:\\:2\\:22", row.nota || "");
        await page.press("#M0\\:46\\:\\:\\:2\\:22", "Enter");
        await page.waitForTimeout(2000);

        // Demais campos
        await fillSafe(page, '[name="medida"]',              row.medida,              logs);
        await fillSafe(page, '[name="matricula"]',           row.matricula,           logs);
        await fillSafe(page, '[name="acao"]',                row.acao,                logs);
        await fillSafe(page, '[name="respTec"]',             row.respTec,             logs);
        await fillSafe(page, '[name="mop"]',                 row.mop,                 logs);
        await fillSafe(page, '[name="contrato"]',            row.contrato,            logs);
        await fillSafe(page, '[name="codContratada"]',       row.codContratada,       logs);
        await fillSafe(page, '[name="inicioPrevisto"]',      row.inicioPrevisto,      logs);
        await fillSafe(page, '[name="duracao"]',             row.duracao,             logs);
        await fillSafe(page, '[name="terminoPrevisto"]',     row.terminoPrevisto,     logs);
        await fillSafe(page, '[name="terminoReal"]',         row.terminoReal,         logs);
        await fillSafe(page, '[name="percentualExecutado"]', row.percentualExecutado, logs);
        await fillSafe(page, '[name="observacao"]',          row.observacao,          logs);

        // Salvar
        await page.click('[id*="save"], [id*="gravar"], [title*="Gravar"]');
        await page.waitForTimeout(2000);

        logLine(logs, `✔ Nota ${row.nota} salva.`);

        // Voltar para próxima entrada
        if (i < rows.length - 1) {
          await page.click("#sf");
          await page.waitForTimeout(500);
          await page.click("#__tile18");
          await page.waitForTimeout(2000);
        }
      } catch (rowError) {
        logLine(logs, `⚠ Erro na linha ${i + 1} (nota ${row.nota}): ${rowError.message}`);
      }

      if (typeof onProgress === "function")
        onProgress({
          current: i + 1,
          total: rows.length,
          percentage: ((i + 1) / rows.length) * 100,
          currentRow: row,
        });
    }

    return {
      success: true,
      message: `${rows.length} registro(s) processado(s) com sucesso.`,
      logs,
    };
  } catch (error) {
    logLine(logs, `[ERRO FATAL] ${error.message}`);
    return { success: false, error: error.message, logs };
  } finally {
    await browser.close();
  }
}

module.exports = { runScraper };