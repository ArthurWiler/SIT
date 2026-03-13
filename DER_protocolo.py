"""
DER_protocolo.py  —  Scrapper: Protocolar pedido DER (nova localização)
=======================================================================
Este script pode ser invocado de duas formas:

  1. Via backend Node.js (modo integrado):
       Os dados chegam como JSON via stdin.
       python DER_protocolo.py       ← lê sys.stdin

  2. Diretamente (modo standalone/debug):
       python DER_protocolo.py --standalone
       Usa variáveis de ambiente definidas em .env ou hardcoded para testes.

Estrutura esperada do JSON de entrada:
{
  "processo":   "1300.01.000000/2024",
  "solicitacao":"12345",
  "nota":       "56789",
  "data":       "2024-06-15",
  "contato":    "Nome Completo",
  "telefone":   "31998901530",
  "objetivo":   "Solicitação para instalação de rede...",
  "rodovia":    "MG-010",
  "km":         "45+200",
  "municipio":  "Vespasiano",
  "sentido":    "Ocupação Transversal",
  "pista":      "Dupla",
  "pista_lado": "Centro",
  "extensao":   "281",
  "largura":    "15",
  "posicao":    "Entre bordos de pista e linhas de offset",
  "tipo":       "Aérea",
  "observacao": "Próximo a...",
  "anexos":     ["C:/path/to/file1.pdf", "C:/path/to/file2.png"],
  "matricula":  "12345"
}
"""

import os
import sys
import json
import time
import logging
from pathlib import Path
from typing import List, Dict, Optional

from playwright.sync_api import sync_playwright, TimeoutError as PlaywrightTimeoutError

# ── Carrega .env se disponível ─────────────────────────────────────
try:
    from dotenv import load_dotenv

    load_dotenv()
except ImportError:
    pass  # dotenv opcional

# ── Logging ─────────────────────────────────────────────────────────
# IMPORTANTE: usar print() em vez de logger para que o Node.js capture
# via stdout de forma simples. O logger vai para stderr (também capturado).
logging.basicConfig(
    level=logging.INFO,
    format="%(levelname)s | %(message)s",
    stream=sys.stderr,  # stderr separado do stdout de progresso
)
logger = logging.getLogger("der_protocolo")

# ── Constantes ───────────────────────────────────────────────────────
URL_LOGIN = "https://portal.der.mg.gov.br/portal-servicos-frontend/dynamic-menu/11"

# Credenciais padrão via env (usadas apenas no modo standalone)
DER_USER = os.getenv("DER_USER", "")
DER_PWD = os.getenv("DER_PWD", "")


# ====================================================================
# LEITURA DE DADOS DE ENTRADA
# ====================================================================


def ler_dados_stdin() -> Dict:
    """
    Lê o JSON enviado pelo backend Node.js via stdin.
    Retorna o dicionário com os dados do formulário.
    """
    print("[PROTOCOLO] Aguardando dados via stdin...")
    raw = sys.stdin.read().strip()
    if not raw:
        raise ValueError("Nenhum dado recebido via stdin.")
    dados = json.loads(raw)
    print(f"[PROTOCOLO] Dados recebidos para processo: {dados.get('processo', '?')}")
    return dados


def dados_standalone() -> Dict:
    """
    Dados de exemplo para execução direta (testes sem Node.js).
    Adapte conforme necessário.
    """
    return {
        "processo": "1300.01.000000/2024",
        "solicitacao": "00001",
        "nota": "56789",
        "data": "2024-06-15",
        "contato": "Arthur Wiler Campos Oliveira",
        "telefone": "31998901530",
        "objetivo": "Solicitação para instalação de rede de distribuição rural.",
        "rodovia": "BR381",
        "km": "Próximo a Itaguara",
        "municipio": "Itaguara",
        "sentido": "Ocupação Transversal",
        "pista": "Dupla",
        "pista_lado": "Centro",
        "extensao": "281",
        "largura": "15",
        "posicao": "Entre bordos de pista e linhas de offset",
        "tipo": "Aérea",
        "observacao": "Poste de concreto",
        "anexos": [],
        "matricula": "standalone",
    }


# ====================================================================
# FUNÇÕES DE AUTOMAÇÃO PLAYWRIGHT
# ====================================================================


def login_and_navigate(page, user: str, pwd: str):
    """
    Realiza login no portal DER e navega até o Dashboard da Faixa de Domínio.
    Retorna o frame (iframe ou página principal) onde a automação continuará.
    """
    print("[LOGIN] Abrindo URL de login...")
    page.goto(URL_LOGIN, timeout=60_000)

    page.wait_for_selector("#identificacao", timeout=15_000)
    page.fill("#identificacao", user)

    page.wait_for_selector("#senha", timeout=15_000)
    page.fill("#senha", pwd)

    page.wait_for_timeout(3_000)
    page.click("//button[.//span[text()='Entrar']]")
    page.wait_for_timeout(5_000)

    page.wait_for_selector(
        "//a[.//span[text()='Dashboard da Faixa de Domínio']]", timeout=20_000
    )
    print("[LOGIN] Login realizado. Navegando para Dashboard...")
    page.click("//a[.//span[text()='Dashboard da Faixa de Domínio']]")

    # Tentar usar iframe se presente
    try:
        iframe_el = page.wait_for_selector("iframe", timeout=10_000)
        frame = iframe_el.content_frame()
        print("[LOGIN] Iframe detectado.")
        return frame
    except PlaywrightTimeoutError:
        logger.warning("iframe não encontrado; usando página principal.")
        return page


def abrir_nova_solicitacao(frame):
    """
    Clica no botão de nova solicitação (ícone Add).
    """
    print("[FORM] Abrindo formulário de nova solicitação...")
    try:
        frame.locator("button:has(svg[data-testid='AddIcon'])").first.click(
            timeout=8_000
        )
        frame.wait_for_timeout(2_000)
    except Exception as e:
        logger.exception("Erro ao abrir nova solicitação: %s", e)
        raise


def preencher_dados_cadastrais(frame, dados: Dict):
    """
    Passo 1: Dados Cadastrais (contato + telefone).
    """
    print("[FORM] Preenchendo Dados Cadastrais...")

    contato = dados.get("contato", "")
    telefone = dados.get("telefone", "")

    frame.wait_for_selector("#nmContato", timeout=10_000)
    frame.fill("#nmContato", contato)

    frame.wait_for_selector("#nuCelularContato", timeout=10_000)
    frame.fill("#nuCelularContato", telefone)

    _clicar_proximo(frame)
    print("[FORM] Dados Cadastrais preenchidos.")


def preencher_dados_solicitacao(frame, dados: Dict):
    """
    Passo 2: Dados da Solicitação (tipo + objetivo).
    ATENÇÃO: o índice do dropdown (li[26]) pode variar conforme o sistema.
             Ajuste conforme necessário.
    """
    print("[FORM] Preenchendo Dados da Solicitação...")

    objetivo = dados.get("objetivo", "")

    # ── Selecionar tipo no dropdown ──────────────────────────────────
    # PONTO DE ADAPTAÇÃO: o índice `li[26]` é específico para
    # "Instalação de rede elétrica" — ajuste conforme o tipo da solicitação.
    frame.locator("button[aria-label='Open']").click(timeout=8_000)
    frame.locator("//ul//li[26]").first.click(timeout=8_000)

    frame.wait_for_selector("#deObjetivo", timeout=10_000)
    frame.fill("#deObjetivo", objetivo)

    _clicar_proximo(frame)
    print("[FORM] Dados da Solicitação preenchidos.")


def preencher_localizacao(frame, dados: Dict):
    """
    Passo 3: Localização.
    """
    print("[FORM] Preenchendo Localização...")

    # Clicar em "Nova Localização"
    btn_nova = frame.locator("button:has-text('Nova Localização')").first
    if btn_nova.count() > 0:
        btn_nova.click()
        frame.wait_for_timeout(1_500)
    else:
        logger.warning("Botão 'Nova Localização' não encontrado.")

    # Preencher campos de localização
    _fill_if_exists(frame, "#cdSentido", dados.get("sentido", ""))
    (
        frame.page.keyboard.press("Enter")
        if hasattr(frame, "page")
        else frame.keyboard.press("Enter")
    )

    # Checkbox "Acesso N"
    try:
        frame.check("input[name='flAcesso'][value='N']")
    except Exception:
        logger.debug("Checkbox flAcesso não encontrado — pulando.")

    _fill_if_exists(frame, "#sgRodovia", dados.get("rodovia", ""))
    _press_enter(frame)

    _fill_if_exists(frame, "#deTrecho", dados.get("km", ""))

    _fill_if_exists(frame, "#cdPista", dados.get("pista", ""))
    _press_enter(frame)

    _fill_if_exists(frame, "#flLadoPista", dados.get("pista_lado", ""))
    _press_enter(frame)

    _fill_if_exists(frame, "#cdMunicipio", dados.get("municipio", ""))
    _press_enter(frame)

    _fill_if_exists(frame, "#vlExtensao", str(dados.get("extensao", "")))
    _fill_if_exists(frame, "#vlLargura", str(dados.get("largura", "")))
    _fill_if_exists(frame, "#cdPosicao", dados.get("posicao", ""))
    _press_enter(frame)

    # Tipo aérea/subterrânea
    tipo = dados.get("tipo", "")
    if tipo:
        _fill_if_exists(frame, "#flAereaSubterranea", tipo)
        _press_enter(frame)

    _fill_if_exists(frame, "#dePontoNotavel", dados.get("observacao", ""))

    _clicar_proximo(frame)
    print("[FORM] Localização preenchida.")


def anexar_arquivos(frame, anexos: List[str]):
    """
    Passo 4: Anexos.
    Faz upload dos arquivos listados em `anexos` (paths no disco local).

    PONTO DE ADAPTAÇÃO: o seletor do input de upload pode variar.
    Ajuste o seletor conforme o comportamento do portal DER.
    """
    if not anexos:
        print("[FORM] Nenhum anexo para enviar.")
        return

    print(f"[FORM] Enviando {len(anexos)} anexo(s)...")

    for path_arquivo in anexos:
        if not os.path.exists(path_arquivo):
            logger.warning("Arquivo não encontrado: %s", path_arquivo)
            print(f"[AVISO] Arquivo não encontrado: {path_arquivo}")
            continue
        try:
            # PONTO DE ADAPTAÇÃO: ajuste o seletor conforme o portal
            with frame.expect_file_chooser(timeout=5_000) as fc_info:
                frame.locator("button:has-text('Adicionar arquivo')").first.click(
                    timeout=5_000
                )
            file_chooser = fc_info.value
            file_chooser.set_files(path_arquivo)
            frame.wait_for_timeout(1_000)
            print(f"[FORM] Anexo enviado: {os.path.basename(path_arquivo)}")
        except Exception as e:
            logger.warning("Erro ao enviar anexo %s: %s", path_arquivo, e)
            print(f"[AVISO] Falha ao enviar {os.path.basename(path_arquivo)}: {e}")


def finalizar_protocolo(frame):
    """
    Passo 5: Submete o formulário clicando em "Finalizar" ou "Enviar".

    PONTO DE ADAPTAÇÃO: o texto do botão de submissão pode variar
    dependendo da etapa do wizard.
    """
    print("[FORM] Finalizando protocolo...")

    # Tenta variações comuns do botão de finalização
    for texto in ["Finalizar", "Enviar", "Confirmar", "Salvar"]:
        btn = frame.locator(f"button:has-text('{texto}')").first
        if btn.count() > 0:
            btn.click(timeout=10_000)
            frame.wait_for_timeout(3_000)
            print(f"[FORM] Botão '{texto}' clicado.")
            return

    logger.warning("Botão de finalização não encontrado — verifique o seletor.")
    print("[AVISO] Botão de finalização não encontrado.")


# ── Helpers internos ─────────────────────────────────────────────────


def _clicar_proximo(frame):
    """Clica no botão 'Próximo' do wizard."""
    btn = frame.locator("button:has-text('Próximo')").first
    if btn.count() > 0:
        btn.click()
        frame.wait_for_timeout(1_500)
    else:
        logger.warning("Botão 'Próximo' não encontrado.")


def _fill_if_exists(frame, selector: str, value: str):
    """Preenche um campo se ele existir e o valor não for vazio."""
    if not value:
        return
    try:
        frame.wait_for_selector(selector, timeout=5_000)
        frame.fill(selector, value)
    except Exception:
        logger.debug("Seletor não encontrado: %s", selector)


def _press_enter(frame):
    """Pressiona Enter (funciona tanto em frame quanto em page)."""
    try:
        kb = frame.page.keyboard if hasattr(frame, "page") else frame.keyboard
        kb.press("Enter")
    except Exception:
        pass


# ====================================================================
# FLUXO PRINCIPAL
# ====================================================================


def executar_protocolo(dados: Dict):
    """
    Orquestra todo o fluxo de automação com Playwright.
    """
    usuario = dados.get("DER_USER") or DER_USER
    senha = dados.get("DER_PWD") or DER_PWD
    anexos = dados.get("anexos", [])

    if not usuario or not senha:
        raise ValueError(
            "Credenciais DER não fornecidas. "
            "Defina 'DER_USER'/'DER_PWD' no JSON ou as variáveis de ambiente DER_USER/DER_PWD."
        )

    print(f"[PROTOCOLO] Iniciando para processo: {dados.get('processo')}")
    print(
        f"[PROTOCOLO] Rodovia: {dados.get('rodovia')} | Município: {dados.get('municipio')}"
    )

    with sync_playwright() as p:
        browser = p.chromium.launch(
            channel="msedge",
            headless=False,  # PONTO DE ADAPTAÇÃO: use headless=False para depuração visual
        )
        context = browser.new_context()
        page = context.new_page()

        try:
            frame = login_and_navigate(page, usuario, senha)

            abrir_nova_solicitacao(frame)
            preencher_dados_cadastrais(frame, dados)
            preencher_dados_solicitacao(frame, dados)
            preencher_localizacao(frame, dados)
            anexar_arquivos(frame, anexos)
            finalizar_protocolo(frame)

            print("[PROTOCOLO] ✔ Protocolo finalizado com sucesso.")

        except PlaywrightTimeoutError as e:
            print(f"[ERRO] Timeout durante automação: {e}")
            raise
        except Exception as e:
            print(f"[ERRO] Falha na automação: {e}")
            raise
        finally:
            browser.close()


# ====================================================================
# ENTRY POINT
# ====================================================================

if __name__ == "__main__":
    standalone = "--standalone" in sys.argv

    try:
        if standalone:
            print("[MODO] Standalone — usando dados de exemplo.")
            dados = dados_standalone()
        else:
            # Modo integrado: recebe dados via stdin do Node.js
            dados = ler_dados_stdin()

        executar_protocolo(dados)
        sys.exit(0)

    except Exception as exc:
        print(f"[ERRO FATAL] {exc}", file=sys.stderr)
        sys.exit(1)
