// =====================================================================
// protocolar_der.js  —  Módulo: "Protocolar pedido DER" (3 tipos)
// Carregado após renderer.js (ver index.html).
//
// Responsabilidades:
//   • Sub-abas: Transversal / Longitudinal / Combinada
//   • Campos condicionais por tipo
//   • Geração dinâmica de coordenadas (Combinada)
//   • Conversão automática UTM → Lat/Lon
//   • Drag-and-drop de JSON e Anexos
//   • POST /api/protocolar-der/:tipo + polling de logs/status
//   • Limpeza pós-execução
//   • Indicador de documentos fixos
// =====================================================================

(function () {
  "use strict";

  // ─────────────────────────────────────────────────────────────────
  // Estado interno
  // ─────────────────────────────────────────────────────────────────

  let currentSubTab = "transversal";
  let currentJobId = null;
  let pollInterval = null;
  let logOffset = 0;

  /** @type {Object.<string, File[]>} */
  let anexosSeparados = {
    art: [],
    cnpj: [],
    contrato: [],
    cronograma: [],
    identificacao: [],
    estatuto: [],
    sinalizacao: [],
    requerimento: [],
    ocupacao: [],
  };

  // ─────────────────────────────────────────────────────────────────
  // Init
  // ─────────────────────────────────────────────────────────────────

  function init() {
    if (
      typeof userHasPermission === "function" &&
      !userHasPermission("tecnico")
    )
      return;

    _bindSubTabs();
    _bindDropZoneJSON();
    _bindDropZoneAnexos();
    _bindUTMAutoConvert();
    _bindUTMAutoConvertB();
    _bindBtnExecutar();
    _bindBtnCancelar();
    _bindBtnLimparLogs();
    _bindCombinadaQtd();
    _loadDocumentosFixos();
    _applySubTab("transversal");
  }

  // =====================================================================
  // SUB-ABAS
  // =====================================================================

  function _bindSubTabs() {
    document.querySelectorAll(".protocolar-subtab").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var subtab = btn.getAttribute("data-subtab");
        _applySubTab(subtab);
      });
    });
  }

  function _applySubTab(subtab) {
    currentSubTab = subtab;

    // Atualizar botões
    document.querySelectorAll(".protocolar-subtab").forEach(function (btn) {
      btn.classList.toggle(
        "active",
        btn.getAttribute("data-subtab") === subtab,
      );
    });

    // Sentido agora é campo hidden — definido automaticamente por tipo
    var sentidoEl = document.getElementById("pf-sentido");
    var pistaEl = document.getElementById("pf-pista-lado");
    var larguraEl = document.getElementById("pf-largura");
    var posicaoEl = document.getElementById("pf-posicao");
    var tipoEl = document.getElementById("pf-tipo");
    var kmSection = document.getElementById("pf-km-section");
    var kmFinalSection = document.getElementById("pf-km-final-section");
    var coordBSection = document.getElementById("pf-coord-b-section");
    var coordMain = document.getElementById("pf-coord-main");
    var coordDivider = document.getElementById("pf-coord-divider");
    var combinadaQtd = document.getElementById("pf-combinada-qtd");
    var combinadaDynamic = document.getElementById("pf-combinada-dynamic");

    // Reset: mostrar campos comuns, esconder condicionais
    kmSection.style.display = "none";
    kmFinalSection.style.display = "none";
    coordBSection.style.display = "none";
    coordMain.style.display = "";
    coordDivider.style.display = "";
    combinadaQtd.style.display = "none";
    combinadaDynamic.style.display = "none";
    combinadaDynamic.innerHTML = "";

    // Visibilidade dos campos globais (pista, largura, posicao, tipo)
    // Na aba combinada estes campos ficam dentro de cada ocupação
    var globalFieldsParents = [pistaEl, larguraEl, posicaoEl, tipoEl].map(
      function (el) {
        return el ? el.closest(".pf-group") : null;
      },
    );

    switch (subtab) {
      case "transversal":
        sentidoEl.value = "Ocupação Transversal";
        pistaEl.value = "Transversal";
        pistaEl.disabled = true;
        coordDivider.textContent = "Coordenadas";
        globalFieldsParents.forEach(function (p) {
          if (p) p.style.display = "";
        });
        break;

      case "longitudinal":
        sentidoEl.value = "Ocupação Longitudinal";
        pistaEl.disabled = false;
        kmSection.style.display = "";
        kmFinalSection.style.display = "";
        coordBSection.style.display = "";
        coordDivider.textContent = "Coordenada A (Início)";
        globalFieldsParents.forEach(function (p) {
          if (p) p.style.display = "";
        });
        break;

      case "combinada":
        // Na aba combinada: esconder campos globais de pista/largura/posicao/tipo
        // Eles serão preenchidos individualmente por ocupação
        sentidoEl.value = "";
        globalFieldsParents.forEach(function (p) {
          if (p) p.style.display = "none";
        });
        coordMain.style.display = "none";
        coordDivider.style.display = "none";
        combinadaQtd.style.display = "flex";
        combinadaDynamic.style.display = "block";
        _rebuildCombinadaFields();
        break;
    }
  }

  // =====================================================================
  // OCUPAÇÃO COMBINADA — CAMPOS DINÂMICOS
  // =====================================================================

  function _bindCombinadaQtd() {
    var qtdT = document.getElementById("pf-qtd-transversais");
    var qtdL = document.getElementById("pf-qtd-longitudinais");
    if (qtdT) qtdT.addEventListener("input", _rebuildCombinadaFields);
    if (qtdL) qtdL.addEventListener("input", _rebuildCombinadaFields);
  }

  function _rebuildCombinadaFields() {
    var container = document.getElementById("pf-combinada-dynamic");
    if (!container) return;
    container.innerHTML = "";

    var qtdT = parseInt(
      document.getElementById("pf-qtd-transversais").value || "0",
      10,
    );
    var qtdL = parseInt(
      document.getElementById("pf-qtd-longitudinais").value || "0",
      10,
    );

    // ── Ocupações Transversais ──
    for (var i = 1; i <= qtdT; i++) {
      var section = document.createElement("div");
      section.className = "pf-dynamic-section";
      section.innerHTML =
        '<div class="pf-dynamic-label">Ocupação Transversal #' +
        i +
        "</div>" +
        '<div class="protocolar-form-grid">' +
        _perOcupacaoFieldsHTML("comb-t" + i) +
        _coordHTML("comb-t" + i) +
        "</div>";
      container.appendChild(section);
    }

    // ── Ocupações Longitudinais ──
    for (var j = 1; j <= qtdL; j++) {
      var section2 = document.createElement("div");
      section2.className = "pf-dynamic-section";
      section2.innerHTML =
        '<div class="pf-dynamic-label">Ocupação Longitudinal #' +
        j +
        "</div>" +
        '<div class="protocolar-form-grid">' +
        _perOcupacaoFieldsHTML("comb-l" + j) +
        '<div class="pf-group"><label for="comb-l' +
        j +
        '-km-ini">KM Inicial *</label>' +
        '<input type="number" id="comb-l' +
        j +
        '-km-ini" placeholder="45.123" step="0.001" min="0"></div>' +
        '<div class="pf-group"><label for="comb-l' +
        j +
        '-km-fin">KM Final *</label>' +
        '<input type="number" id="comb-l' +
        j +
        '-km-fin" placeholder="48.500" step="0.001" min="0"></div>' +
        '<div class="pf-divider">Coordenada A</div>' +
        _coordHTML("comb-l" + j + "-a") +
        '<div class="pf-divider">Coordenada B</div>' +
        _coordHTML("comb-l" + j + "-b") +
        "</div>";
      container.appendChild(section2);
    }

    // Bind UTM auto-convert para campos dinâmicos
    var fusos = container.querySelectorAll('[id$="-fuso"]');
    for (var k = 0; k < fusos.length; k++) {
      var prefix = fusos[k].id.replace("-fuso", "");
      _bindDynamicUTM(prefix);
    }
  }

  /**
   * Gera HTML dos campos específicos por ocupação (lado da pista, largura, posição, tipo).
   * Usado exclusivamente na aba Combinada para que cada travessia tenha seus próprios valores.
   * @param {string} prefix — prefixo único do grupo (ex: 'comb-t1', 'comb-l2')
   */
  function _perOcupacaoFieldsHTML(prefix) {
    return (
      "" +
      '<div class="pf-group">' +
      '<label for="' +
      prefix +
      '-pista-lado">Lado da Pista</label>' +
      '<select id="' +
      prefix +
      '-pista-lado">' +
      '<option value="">Selecione...</option>' +
      '<option value="Ambos">Ambos</option>' +
      '<option value="Centro">Centro</option>' +
      '<option value="Direito">Direito</option>' +
      '<option value="Esquerdo">Esquerdo</option>' +
      '<option value="Não conhecido">Não conhecido</option>' +
      '<option value="Transversal">Transversal</option>' +
      "</select>" +
      "</div>" +
      '<div class="pf-group">' +
      '<label for="' +
      prefix +
      '-largura">Largura (m)</label>' +
      '<input type="number" id="' +
      prefix +
      '-largura" placeholder="15">' +
      "</div>" +
      '<div class="pf-group">' +
      '<label for="' +
      prefix +
      '-posicao">Posição</label>' +
      '<select id="' +
      prefix +
      '-posicao">' +
      '<option value="">Selecione...</option>' +
      '<option value="Entre bordos de pista e linhas de offset">Entre bordos de pista e linhas de offset</option>' +
      '<option value="Entre linhas de offset e cerca de vedação">Entre linhas de offset e cerca de vedação</option>' +
      '<option value="Sob o canteiro central">Sob o canteiro central</option>' +
      "</select>" +
      "</div>" +
      '<div class="pf-group">' +
      '<label for="' +
      prefix +
      '-tipo">Tipo</label>' +
      '<select id="' +
      prefix +
      '-tipo">' +
      '<option value="">Selecione...</option>' +
      '<option value="Aérea">Aérea</option>' +
      '<option value="Subterrânea">Subterrânea</option>' +
      '<option value="Nível da Pista">Nível da Pista</option>' +
      "</select>" +
      "</div>"
    );
  }

  function _coordHTML(prefix) {
    return (
      "" +
      '<div class="pf-group pf-group-coord">' +
      '<label for="' +
      prefix +
      '-fuso">Fuso UTM</label>' +
      '<input type="number" id="' +
      prefix +
      '-fuso" placeholder="23" min="1" max="60">' +
      "</div>" +
      '<div class="pf-group pf-group-coord">' +
      '<label for="' +
      prefix +
      '-utm-e">UTM Easting (E)</label>' +
      '<input type="text" id="' +
      prefix +
      '-utm-e" placeholder="612345.67">' +
      "</div>" +
      '<div class="pf-group pf-group-coord">' +
      '<label for="' +
      prefix +
      '-utm-n">UTM Northing (N)</label>' +
      '<input type="text" id="' +
      prefix +
      '-utm-n" placeholder="7812345.67">' +
      "</div>" +
      '<div class="pf-group pf-group-coord">' +
      '<label for="' +
      prefix +
      '-lat">Latitude <span class="pf-auto-badge">AUTO</span></label>' +
      '<input type="text" id="' +
      prefix +
      '-lat" placeholder="-19.9123456" autocomplete="off">' +
      "</div>" +
      '<div class="pf-group pf-group-coord">' +
      '<label for="' +
      prefix +
      '-lon">Longitude <span class="pf-auto-badge">AUTO</span></label>' +
      '<input type="text" id="' +
      prefix +
      '-lon" placeholder="-43.9456789" autocomplete="off">' +
      "</div>"
    );
  }

  function _bindDynamicUTM(prefix) {
    ["fuso", "utm-e", "utm-n"].forEach(function (suffix) {
      var el = document.getElementById(prefix + "-" + suffix);
      if (el)
        el.addEventListener("input", function () {
          _tryUTMConvertGeneric(prefix);
        });
    });
  }

  function _tryUTMConvertGeneric(prefix) {
    var fusoEl = document.getElementById(prefix + "-fuso");
    var utmEEl = document.getElementById(prefix + "-utm-e");
    var utmNEl = document.getElementById(prefix + "-utm-n");
    var latEl = document.getElementById(prefix + "-lat");
    var lonEl = document.getElementById(prefix + "-lon");
    if (!fusoEl || !utmEEl || !utmNEl || !latEl || !lonEl) return;

    var fuso = parseInt(fusoEl.value.trim(), 10);
    var utmE = parseFloat(utmEEl.value.trim().replace(",", "."));
    var utmN = parseFloat(utmNEl.value.trim().replace(",", "."));

    if (!fuso || isNaN(fuso) || fuso < 1 || fuso > 60) {
      latEl.value = "";
      lonEl.value = "";
      return;
    }
    if (isNaN(utmE) || isNaN(utmN)) {
      latEl.value = "";
      lonEl.value = "";
      return;
    }

    try {
      var result = utmToLatLon(utmE, utmN, fuso, true);
      if (
        result.lat < -35 ||
        result.lat > 6 ||
        result.lon < -75 ||
        result.lon > -28
      ) {
        latEl.value = "";
        lonEl.value = "";
        return;
      }
      latEl.value = result.lat.toFixed(7);
      lonEl.value = result.lon.toFixed(7);
      _flashField(latEl);
      _flashField(lonEl);
    } catch (e) {
      latEl.value = "";
      lonEl.value = "";
    }
  }

  function _readCoord(prefix) {
    return {
      fuso: (document.getElementById(prefix + "-fuso") || {}).value || "",
      utm_e: (document.getElementById(prefix + "-utm-e") || {}).value || "",
      utm_n: (document.getElementById(prefix + "-utm-n") || {}).value || "",
      latitude: (document.getElementById(prefix + "-lat") || {}).value || "",
      longitude: (document.getElementById(prefix + "-lon") || {}).value || "",
    };
  }

  // =====================================================================
  // DOCUMENTOS FIXOS
  // =====================================================================

  function _loadDocumentosFixos() {
    fetch("/api/documentos-fixos")
      .then(function (resp) {
        return resp.json();
      })
      .then(function (data) {
        if (data.ok && data.files && data.files.length > 0) {
          var banner = document.getElementById("pf-docs-fixos-banner");
          var text = document.getElementById("pf-docs-fixos-text");
          if (banner) banner.style.display = "flex";
          if (text)
            text.textContent =
              data.files.length +
              " documento(s) fixo(s) serão anexados automaticamente: " +
              data.files
                .map(function (f) {
                  return f.name;
                })
                .join(", ");
        }
      })
      .catch(function (e) {
        console.warn(
          "[protocolar] Erro ao carregar documentos fixos:",
          e.message,
        );
      });
  }

  // =====================================================================
  // CONVERSÃO UTM → LAT/LON (WGS84)
  // =====================================================================

  function utmToLatLon(easting, northing, zoneNum, southern) {
    if (southern === undefined) southern = true;
    var k0 = 0.9996,
      a = 6378137.0,
      e2 = 0.00669437999014,
      ep2 = e2 / (1 - e2);
    var x = easting - 500000.0;
    var y = southern ? northing - 10000000.0 : northing;
    var lonOrigin = (zoneNum - 1) * 6 - 180 + 3;
    var M = y / k0;
    var mu =
      M /
      (a *
        (1 -
          e2 / 4 -
          (3 * Math.pow(e2, 2)) / 64 -
          (5 * Math.pow(e2, 3)) / 256));
    var e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
    var phi1 =
      mu +
      ((3 * e1) / 2 - (27 * Math.pow(e1, 3)) / 32) * Math.sin(2 * mu) +
      ((21 * Math.pow(e1, 2)) / 16 - (55 * Math.pow(e1, 4)) / 32) *
        Math.sin(4 * mu) +
      ((151 * Math.pow(e1, 3)) / 96) * Math.sin(6 * mu) +
      ((1097 * Math.pow(e1, 4)) / 512) * Math.sin(8 * mu);
    var sinP = Math.sin(phi1),
      cosP = Math.cos(phi1),
      tanP = Math.tan(phi1);
    var N1 = a / Math.sqrt(1 - e2 * sinP * sinP);
    var T1 = tanP * tanP,
      C1 = ep2 * cosP * cosP;
    var R1 = (a * (1 - e2)) / Math.pow(1 - e2 * sinP * sinP, 1.5);
    var D = x / (N1 * k0);
    var latRad =
      phi1 -
      ((N1 * tanP) / R1) *
        ((D * D) / 2 -
          ((5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * Math.pow(D, 4)) /
            24 +
          ((61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ep2 - 3 * C1 * C1) *
            Math.pow(D, 6)) /
            720);
    var lonRad =
      (D -
        ((1 + 2 * T1 + C1) * Math.pow(D, 3)) / 6 +
        ((5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ep2 + 24 * T1 * T1) *
          Math.pow(D, 5)) /
          120) /
      cosP;
    return {
      lat: +((latRad * 180) / Math.PI).toFixed(8),
      lon: +((lonRad * 180) / Math.PI + lonOrigin).toFixed(8),
    };
  }

  function _tryUTMConvert() {
    var fusoEl = document.getElementById("pf-fuso");
    var utmEEl = document.getElementById("pf-utm-e");
    var utmNEl = document.getElementById("pf-utm-n");
    var latEl = document.getElementById("pf-latitude");
    var lonEl = document.getElementById("pf-longitude");
    if (!fusoEl || !utmEEl || !utmNEl || !latEl || !lonEl) return;

    var fuso = parseInt(fusoEl.value.trim(), 10);
    var utmE = parseFloat(utmEEl.value.trim().replace(",", "."));
    var utmN = parseFloat(utmNEl.value.trim().replace(",", "."));

    if (!fuso || isNaN(fuso) || fuso < 1 || fuso > 60) {
      if (fusoEl.value.trim()) _log("Fuso inválido (use 1–60).", "error");
      latEl.value = "";
      lonEl.value = "";
      return;
    }
    if (isNaN(utmE) || isNaN(utmN)) {
      latEl.value = "";
      lonEl.value = "";
      return;
    }

    try {
      var r = utmToLatLon(utmE, utmN, fuso, true);
      if (r.lat < -35 || r.lat > 6 || r.lon < -75 || r.lon > -28) {
        latEl.value = "";
        lonEl.value = "";
        _log("⚠ Resultado fora dos limites do Brasil.", "error");
        return;
      }
      latEl.value = r.lat.toFixed(7);
      lonEl.value = r.lon.toFixed(7);
      _flashField(latEl);
      _flashField(lonEl);
      _log(
        "UTM convertido → Lat: " + latEl.value + "  |  Lon: " + lonEl.value,
        "success",
      );
    } catch (e) {
      latEl.value = "";
      lonEl.value = "";
      _log("Erro na conversão UTM: " + e.message, "error");
    }
  }

  function _tryUTMConvertB() {
    var fusoEl = document.getElementById("pf-fuso-b");
    var utmEEl = document.getElementById("pf-utm-e-b");
    var utmNEl = document.getElementById("pf-utm-n-b");
    var latEl = document.getElementById("pf-latitude-b");
    var lonEl = document.getElementById("pf-longitude-b");
    if (!fusoEl || !utmEEl || !utmNEl || !latEl || !lonEl) return;

    var fuso = parseInt(fusoEl.value.trim(), 10);
    var utmE = parseFloat(utmEEl.value.trim().replace(",", "."));
    var utmN = parseFloat(utmNEl.value.trim().replace(",", "."));

    if (!fuso || isNaN(fuso) || fuso < 1 || fuso > 60) {
      latEl.value = "";
      lonEl.value = "";
      return;
    }
    if (isNaN(utmE) || isNaN(utmN)) {
      latEl.value = "";
      lonEl.value = "";
      return;
    }

    try {
      var r = utmToLatLon(utmE, utmN, fuso, true);
      if (r.lat < -35 || r.lat > 6 || r.lon < -75 || r.lon > -28) {
        latEl.value = "";
        lonEl.value = "";
        return;
      }
      latEl.value = r.lat.toFixed(7);
      lonEl.value = r.lon.toFixed(7);
      _flashField(latEl);
      _flashField(lonEl);
      _log(
        "UTM (B) convertido → Lat: " + latEl.value + "  |  Lon: " + lonEl.value,
        "success",
      );
    } catch (e) {
      latEl.value = "";
      lonEl.value = "";
    }
  }

  function _flashField(el) {
    el.style.transition = "background .15s";
    el.style.background = "#d4f5e2";
    setTimeout(function () {
      el.style.background = "";
    }, 700);
  }

  function _bindUTMAutoConvert() {
    ["pf-fuso", "pf-utm-e", "pf-utm-n"].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener("input", _tryUTMConvert);
    });
  }

  function _bindUTMAutoConvertB() {
    ["pf-fuso-b", "pf-utm-e-b", "pf-utm-n-b"].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener("input", _tryUTMConvertB);
    });
  }

  // =====================================================================
  // DRAG-AND-DROP: JSON
  // =====================================================================

  function _bindDropZoneJSON() {
    var zone = document.getElementById("jsonDropZone");
    var input = document.getElementById("jsonFileInput");
    if (!zone || !input) return;

    zone.addEventListener("click", function () {
      input.click();
    });
    input.addEventListener("change", function () {
      if (input.files && input.files[0]) _processJSONFile(input.files[0]);
    });
    zone.addEventListener("dragover", function (e) {
      e.preventDefault();
      zone.classList.add("drop-zone-hover");
    });
    zone.addEventListener("dragleave", function () {
      zone.classList.remove("drop-zone-hover");
    });
    zone.addEventListener("drop", function (e) {
      e.preventDefault();
      zone.classList.remove("drop-zone-hover");
      var file = e.dataTransfer.files && e.dataTransfer.files[0];
      if (!file) return;
      if (!file.name.toLowerCase().endsWith(".json")) {
        _setJSONStatus("⚠ Apenas arquivos .json são aceitos.", "error");
        return;
      }
      _processJSONFile(file);
    });
  }

  function _processJSONFile(file) {
    var reader = new FileReader();
    reader.onload = function (e) {
      try {
        var dados = JSON.parse(e.target.result);
        _fillFormFromJSON(dados);
        _setJSONStatus("✔ " + file.name + " importado.", "success");
        _log("JSON importado: " + file.name, "success");
      } catch (err) {
        _setJSONStatus("✘ JSON inválido: " + err.message, "error");
        _log("Erro ao ler JSON: " + err.message, "error");
      }
    };
    reader.readAsText(file);
  }

  function _fillFormFromJSON(d) {
    var get = function () {
      var keys = Array.prototype.slice.call(arguments);
      for (var i = 0; i < keys.length; i++) {
        if (
          d[keys[i]] !== undefined &&
          d[keys[i]] !== null &&
          d[keys[i]] !== ""
        )
          return String(d[keys[i]]);
      }
      return "";
    };

    _setField("pf-ns", get("ns", "NS", "nota", "num_nota", "nota_servico"));
    _setField(
      "pf-objetivo",
      get("objetivo", "descricao", "Descrição", "description", "deObjetivo"),
    );
    // Rodovia e município removidos da interface — campos hidden ainda aceitam valor via JSON
    _setField("pf-rodovia", get("rodovia", "sgRodovia", "road", "highway"));
    _setField(
      "pf-municipio",
      get("municipio", "cdMunicipio", "city", "município"),
    );
    // Campos globais (usados em transversal/longitudinal; na combinada são per-ocupação)
    _setField("pf-largura", get("largura", "vlLargura", "width"));
    _setSelect("pf-pista-lado", get("pista_lado", "flLadoPista", "lane_side"));
    _setSelect("pf-posicao", get("posicao", "cdPosicao", "position"));
    _setSelect("pf-tipo", get("tipo", "flAereaSubterranea", "type"));
    _setField("pf-fuso", get("fuso", "zona", "zone", "zoneNumber", "fuso_utm"));
    _setField("pf-utm-e", get("utm_e", "easting", "E", "utmE", "utm_easting"));
    _setField(
      "pf-utm-n",
      get("utm_n", "northing", "N", "utmN", "utm_northing"),
    );

    var latDirect = get("latitude", "lat");
    var lonDirect = get("longitude", "lon");
    if (latDirect) _setField("pf-latitude", latDirect);
    if (lonDirect) _setField("pf-longitude", lonDirect);

    _setField("pf-km-inicial", get("km_inicial"));
    _setField("pf-km-final", get("km_final"));

    if (d.coordenada_b) {
      _setField("pf-fuso-b", String(d.coordenada_b.fuso || ""));
      _setField("pf-utm-e-b", String(d.coordenada_b.utm_e || ""));
      _setField("pf-utm-n-b", String(d.coordenada_b.utm_n || ""));
      if (d.coordenada_b.latitude)
        _setField("pf-latitude-b", String(d.coordenada_b.latitude));
      if (d.coordenada_b.longitude)
        _setField("pf-longitude-b", String(d.coordenada_b.longitude));
      setTimeout(_tryUTMConvertB, 50);
    }

    if (!latDirect || !lonDirect) setTimeout(_tryUTMConvert, 50);

    // ── Importar dados per-ocupação da aba Combinada ──
    // Se o JSON contém arrays de ocupações, preencher os campos dinâmicos
    if (currentSubTab === "combinada") {
      var ocT = d.ocupacoes_transversais || [];
      var ocL = d.ocupacoes_longitudinais || [];

      // Definir quantidade e reconstruir campos dinâmicos
      var qtdTEl = document.getElementById("pf-qtd-transversais");
      var qtdLEl = document.getElementById("pf-qtd-longitudinais");
      if (qtdTEl) qtdTEl.value = String(ocT.length);
      if (qtdLEl) qtdLEl.value = String(ocL.length);
      _rebuildCombinadaFields();

      // Preencher campos de cada ocupação transversal
      setTimeout(function () {
        for (var i = 0; i < ocT.length; i++) {
          var prefix = "comb-t" + (i + 1);
          var ot = ocT[i];
          _setField(prefix + "-fuso", String(ot.fuso || ""));
          _setField(prefix + "-utm-e", String(ot.utm_e || ""));
          _setField(prefix + "-utm-n", String(ot.utm_n || ""));
          if (ot.latitude) _setField(prefix + "-lat", String(ot.latitude));
          if (ot.longitude) _setField(prefix + "-lon", String(ot.longitude));
          // Campos per-ocupação
          _setSelect(prefix + "-pista-lado", String(ot.pista_lado || ""));
          _setField(prefix + "-largura", String(ot.largura || ""));
          _setSelect(prefix + "-posicao", String(ot.posicao || ""));
          _setSelect(prefix + "-tipo", String(ot.tipo || ""));
        }
        // Preencher campos de cada ocupação longitudinal
        for (var j = 0; j < ocL.length; j++) {
          var prefixL = "comb-l" + (j + 1);
          var ol = ocL[j];
          _setField(prefixL + "-km-ini", String(ol.km_inicial || ""));
          _setField(prefixL + "-km-fin", String(ol.km_final || ""));
          // Campos per-ocupação
          _setSelect(prefixL + "-pista-lado", String(ol.pista_lado || ""));
          _setField(prefixL + "-largura", String(ol.largura || ""));
          _setSelect(prefixL + "-posicao", String(ol.posicao || ""));
          _setSelect(prefixL + "-tipo", String(ol.tipo || ""));
          // Coordenadas A e B
          if (ol.coordenada_a) {
            _setField(prefixL + "-a-fuso", String(ol.coordenada_a.fuso || ""));
            _setField(
              prefixL + "-a-utm-e",
              String(ol.coordenada_a.utm_e || ""),
            );
            _setField(
              prefixL + "-a-utm-n",
              String(ol.coordenada_a.utm_n || ""),
            );
            if (ol.coordenada_a.latitude)
              _setField(prefixL + "-a-lat", String(ol.coordenada_a.latitude));
            if (ol.coordenada_a.longitude)
              _setField(prefixL + "-a-lon", String(ol.coordenada_a.longitude));
          }
          if (ol.coordenada_b) {
            _setField(prefixL + "-b-fuso", String(ol.coordenada_b.fuso || ""));
            _setField(
              prefixL + "-b-utm-e",
              String(ol.coordenada_b.utm_e || ""),
            );
            _setField(
              prefixL + "-b-utm-n",
              String(ol.coordenada_b.utm_n || ""),
            );
            if (ol.coordenada_b.latitude)
              _setField(prefixL + "-b-lat", String(ol.coordenada_b.latitude));
            if (ol.coordenada_b.longitude)
              _setField(prefixL + "-b-lon", String(ol.coordenada_b.longitude));
          }
        }
      }, 100);
    }
  }

  function _setField(id, value) {
    var el = document.getElementById(id);
    if (el && value !== "") el.value = value;
  }

  function _setSelect(id, value) {
    if (!value) return;
    var el = document.getElementById(id);
    if (!el || el.tagName !== "SELECT") {
      _setField(id, value);
      return;
    }
    var low = value.toLowerCase();
    var opts = el.options;
    for (var i = 0; i < opts.length; i++) {
      if (
        opts[i].value.toLowerCase() === low ||
        opts[i].textContent.toLowerCase() === low
      ) {
        el.value = opts[i].value;
        return;
      }
    }
  }

  function _setJSONStatus(msg, type) {
    var el = document.getElementById("jsonDropStatus");
    if (!el) return;
    el.textContent = msg;
    el.className = "drop-status drop-status-" + type;
  }

  // =====================================================================
  // DRAG-AND-DROP: Anexos
  // =====================================================================

  function _bindDropZoneAnexos() {
    var fields = [
      ["art", "artDropZone", "artFileInput", "artList"],
      ["cnpj", "cnpjDropZone", "cnpjFileInput", "cnpjList"],
      ["contrato", "contratoDropZone", "contratoFileInput", "contratoList"],
      [
        "cronograma",
        "cronogramaDropZone",
        "cronogramaFileInput",
        "cronogramaList",
      ],
      [
        "identificacao",
        "identificacaoDropZone",
        "identificacaoFileInput",
        "identificacaoList",
      ],
      ["estatuto", "estatutoDropZone", "estatutoFileInput", "estatutoList"],
      [
        "sinalizacao",
        "sinalizacaoDropZone",
        "sinalizacaoFileInput",
        "sinalizacaoList",
      ],
      [
        "requerimento",
        "requerimentoDropZone",
        "requerimentoFileInput",
        "requerimentoList",
      ],
      ["ocupacao", "ocupacaoDropZone", "ocupacaoFileInput", "ocupacaoList"],
    ];
    fields.forEach(function (arr) {
      _bindSingleDropZone(arr[0], arr[1], arr[2], arr[3]);
    });
  }

  function _bindSingleDropZone(field, zoneId, inputId, listId) {
    var zone = document.getElementById(zoneId);
    var input = document.getElementById(inputId);
    if (!zone || !input) return;

    zone.addEventListener("click", function () {
      input.click();
    });
    input.addEventListener("change", function () {
      if (input.files) _addAnexosSep(field, Array.from(input.files), listId);
    });
    zone.addEventListener("dragover", function (e) {
      e.preventDefault();
      zone.classList.add("drop-zone-hover");
    });
    zone.addEventListener("dragleave", function () {
      zone.classList.remove("drop-zone-hover");
    });
    zone.addEventListener("drop", function (e) {
      e.preventDefault();
      zone.classList.remove("drop-zone-hover");
      if (e.dataTransfer.files)
        _addAnexosSep(field, Array.from(e.dataTransfer.files), listId);
    });
  }

  function _addAnexosSep(field, files, listId) {
    files.forEach(function (f) {
      if (
        !anexosSeparados[field].find(function (x) {
          return x.name === f.name;
        })
      ) {
        anexosSeparados[field].push(f);
        _log(
          "Anexo (" +
            field +
            ") adicionado: " +
            f.name +
            " (" +
            _formatBytes(f.size) +
            ")",
          "info",
        );
      }
    });
    _renderAnexosListSep(field, listId);
    var zone = document.getElementById(field + "DropZone");
    if (zone) {
      var textEl = zone.querySelector(".dz-text");
      var count = anexosSeparados[field].length;
      if (textEl)
        textEl.textContent =
          count > 0 ? count + " arquivo(s)" : "Arraste ou clique";
    }
  }

  function _renderAnexosListSep(field, listId) {
    var ul = document.getElementById(listId);
    if (!ul) return;
    ul.innerHTML = "";
    anexosSeparados[field].forEach(function (f, idx) {
      var li = document.createElement("li");
      var nome = document.createElement("span");
      nome.textContent = _fileIcon(f.name) + " " + f.name;
      var btn = document.createElement("button");
      btn.className = "anexo-remove";
      btn.textContent = "✕";
      btn.title = "Remover";
      btn.addEventListener("click", function () {
        anexosSeparados[field].splice(idx, 1);
        _renderAnexosListSep(field, listId);
        var z = document.getElementById(field + "DropZone");
        if (z) {
          var t = z.querySelector(".dz-text");
          if (t)
            t.textContent =
              anexosSeparados[field].length > 0
                ? anexosSeparados[field].length + " arquivo(s)"
                : "Arraste ou clique";
        }
      });
      li.appendChild(nome);
      li.appendChild(btn);
      ul.appendChild(li);
    });
  }

  function _fileIcon(name) {
    var ext = name.split(".").pop().toLowerCase();
    return (
      {
        pdf: "📄",
        png: "🖼",
        jpg: "🖼",
        jpeg: "🖼",
        docx: "📝",
        xlsx: "📊",
        dwg: "📐",
      }[ext] || "📎"
    );
  }

  function _formatBytes(b) {
    if (b < 1024) return b + " B";
    if (b < 1048576) return (b / 1024).toFixed(1) + " KB";
    return (b / 1048576).toFixed(1) + " MB";
  }

  // =====================================================================
  // EXECUÇÃO
  // =====================================================================

  function _bindBtnExecutar() {
    var btn = document.getElementById("btnProtocolarDER");
    if (btn) btn.addEventListener("click", _executar);
  }

  function _bindBtnCancelar() {
    var btn = document.getElementById("btnCancelarDER");
    if (btn) btn.addEventListener("click", _cancelar);
  }

  function _cancelar() {
    if (!currentJobId) return;
    fetch("/api/protocolar/cancel/" + currentJobId, { method: "POST" })
      .then(function () {
        _log("Cancelamento solicitado.", "warn");
      })
      .catch(function (e) {
        _log("Erro ao cancelar: " + e.message, "error");
      });
  }

  function _executar() {
    var ns = (document.getElementById("pf-ns") || {}).value || "";
    ns = ns.trim();

    if (!ns) {
      _log("Campo NS (Nota de Serviço) é obrigatório.", "error");
      return;
    }

    if (currentSubTab === "transversal" || currentSubTab === "longitudinal") {
      var lat = (document.getElementById("pf-latitude") || {}).value || "";
      var lon = (document.getElementById("pf-longitude") || {}).value || "";
      if (!lat.trim() || !lon.trim()) {
        _log(
          "Lat/Lon ausentes. Preencha os campos UTM ou insira as coordenadas manualmente.",
          "error",
        );
        return;
      }
    }

    if (currentSubTab === "longitudinal") {
      var kmIni = (document.getElementById("pf-km-inicial") || {}).value || "";
      var kmFin = (document.getElementById("pf-km-final") || {}).value || "";
      if (!kmIni.trim() || !kmFin.trim()) {
        _log(
          "KM Inicial e KM Final são obrigatórios para Ocupação Longitudinal.",
          "error",
        );
        return;
      }
    }

    // Payload base — rodovia, município e sentido são definidos automaticamente pelo scrapper
    var payload = {
      ns: ns,
      objetivo: (document.getElementById("pf-objetivo") || {}).value || "",
      rodovia: "", // Preenchido automaticamente pelo portal DER com base nas coordenadas
      municipio: "", // Preenchido automaticamente pelo portal DER com base nas coordenadas
      sentido: (document.getElementById("pf-sentido") || {}).value || "",
      pista_lado: (document.getElementById("pf-pista-lado") || {}).value || "",
      largura: (document.getElementById("pf-largura") || {}).value || "15",
      posicao: (document.getElementById("pf-posicao") || {}).value || "",
      tipo: (document.getElementById("pf-tipo") || {}).value || "",
      matricula:
        typeof getUserMatricula === "function" ? getUserMatricula() : "unknown",
    };

    if (currentSubTab === "transversal") {
      payload.latitude =
        (document.getElementById("pf-latitude") || {}).value || "";
      payload.longitude =
        (document.getElementById("pf-longitude") || {}).value || "";
      payload.fuso = (document.getElementById("pf-fuso") || {}).value || "";
      payload.utm_e = (document.getElementById("pf-utm-e") || {}).value || "";
      payload.utm_n = (document.getElementById("pf-utm-n") || {}).value || "";
    }

    if (currentSubTab === "longitudinal") {
      payload.km_inicial =
        (document.getElementById("pf-km-inicial") || {}).value || "";
      payload.km_final =
        (document.getElementById("pf-km-final") || {}).value || "";
      payload.latitude =
        (document.getElementById("pf-latitude") || {}).value || "";
      payload.longitude =
        (document.getElementById("pf-longitude") || {}).value || "";
      payload.fuso = (document.getElementById("pf-fuso") || {}).value || "";
      payload.utm_e = (document.getElementById("pf-utm-e") || {}).value || "";
      payload.utm_n = (document.getElementById("pf-utm-n") || {}).value || "";
      payload.coordenada_a = {
        latitude: payload.latitude,
        longitude: payload.longitude,
        fuso: payload.fuso,
        utm_e: payload.utm_e,
        utm_n: payload.utm_n,
      };
      payload.coordenada_b = {
        latitude: (document.getElementById("pf-latitude-b") || {}).value || "",
        longitude:
          (document.getElementById("pf-longitude-b") || {}).value || "",
        fuso: (document.getElementById("pf-fuso-b") || {}).value || "",
        utm_e: (document.getElementById("pf-utm-e-b") || {}).value || "",
        utm_n: (document.getElementById("pf-utm-n-b") || {}).value || "",
      };
    }

    if (currentSubTab === "combinada") {
      var qtdT = parseInt(
        (document.getElementById("pf-qtd-transversais") || {}).value || "0",
        10,
      );
      var qtdL = parseInt(
        (document.getElementById("pf-qtd-longitudinais") || {}).value || "0",
        10,
      );
      if (qtdT === 0 && qtdL === 0) {
        _log(
          "Informe ao menos uma ocupação transversal ou longitudinal.",
          "error",
        );
        return;
      }

      // Coleta ocupações transversais com campos individuais
      payload.ocupacoes_transversais = [];
      for (var i = 1; i <= qtdT; i++) {
        var coord = _readCoord("comb-t" + i);
        if (!coord.latitude || !coord.longitude) {
          _log(
            "Coordenadas da Ocupação Transversal #" + i + " não preenchidas.",
            "error",
          );
          return;
        }
        // Campos específicos por ocupação (lado pista, largura, posição, tipo)
        var ocT = {
          latitude: coord.latitude,
          longitude: coord.longitude,
          fuso: coord.fuso,
          utm_e: coord.utm_e,
          utm_n: coord.utm_n,
          pista_lado:
            (document.getElementById("comb-t" + i + "-pista-lado") || {})
              .value || "Transversal",
          largura:
            (document.getElementById("comb-t" + i + "-largura") || {}).value ||
            "15",
          posicao:
            (document.getElementById("comb-t" + i + "-posicao") || {}).value ||
            "",
          tipo:
            (document.getElementById("comb-t" + i + "-tipo") || {}).value || "",
        };
        payload.ocupacoes_transversais.push(ocT);
      }

      // Coleta ocupações longitudinais com campos individuais
      payload.ocupacoes_longitudinais = [];
      for (var j = 1; j <= qtdL; j++) {
        var kI =
          (document.getElementById("comb-l" + j + "-km-ini") || {}).value || "";
        var kF =
          (document.getElementById("comb-l" + j + "-km-fin") || {}).value || "";
        if (!kI.trim() || !kF.trim()) {
          _log(
            "KM da Ocupação Longitudinal #" + j + " não preenchidos.",
            "error",
          );
          return;
        }
        var cA = _readCoord("comb-l" + j + "-a");
        var cB = _readCoord("comb-l" + j + "-b");
        if (!cA.latitude || !cA.longitude) {
          _log(
            "Coordenada A da Ocupação Longitudinal #" + j + " não preenchida.",
            "error",
          );
          return;
        }
        // Campos específicos por ocupação longitudinal
        var ocL = {
          km_inicial: kI,
          km_final: kF,
          coordenada_a: cA,
          coordenada_b: cB,
          pista_lado:
            (document.getElementById("comb-l" + j + "-pista-lado") || {})
              .value || "",
          largura:
            (document.getElementById("comb-l" + j + "-largura") || {}).value ||
            "15",
          posicao:
            (document.getElementById("comb-l" + j + "-posicao") || {}).value ||
            "",
          tipo:
            (document.getElementById("comb-l" + j + "-tipo") || {}).value || "",
        };
        payload.ocupacoes_longitudinais.push(ocL);
      }

      if (payload.ocupacoes_transversais.length > 0) {
        payload.latitude = payload.ocupacoes_transversais[0].latitude;
        payload.longitude = payload.ocupacoes_transversais[0].longitude;
      } else if (payload.ocupacoes_longitudinais.length > 0) {
        payload.latitude =
          payload.ocupacoes_longitudinais[0].coordenada_a.latitude;
        payload.longitude =
          payload.ocupacoes_longitudinais[0].coordenada_a.longitude;
      }
    }

    var btn = document.getElementById("btnProtocolarDER");
    var btnCancel = document.getElementById("btnCancelarDER");
    if (btn) btn.disabled = true;
    if (btnCancel) btnCancel.style.display = "inline-block";

    _setExecStatus("Enviando...", "info");
    _setProgress(5, "Enviando dados ao servidor…");
    _log("Iniciando " + currentSubTab + " → NS: " + ns, "info");

    var formData = new FormData();
    formData.append("payload", JSON.stringify(payload));

    Object.keys(anexosSeparados).forEach(function (key) {
      anexosSeparados[key].forEach(function (f) {
        formData.append(key, f);
      });
    });

    fetch("/api/protocolar-der/" + currentSubTab, {
      method: "POST",
      body: formData,
    })
      .then(function (resp) {
        return resp.json();
      })
      .then(function (result) {
        if (result.jobId) {
          currentJobId = result.jobId;
          logOffset = 0;
          _log("Job iniciado: " + result.jobId, "info");
          _setProgress(15, "Scrapper em execução…");
          _startPolling(result.jobId);
        } else {
          _handleFinalResult(result);
        }
      })
      .catch(function (err) {
        _hideProgress();
        _setExecStatus("Erro de conexão: " + err.message, "error");
        _log("Erro de conexão: " + err.message, "error");
        _unlockUI();
      });
  }

  // =====================================================================
  // POLLING DE LOGS
  // =====================================================================

  function _startPolling(jobId) {
    if (pollInterval) clearInterval(pollInterval);

    pollInterval = setInterval(function () {
      fetch("/api/protocolar/logs/" + jobId + "?offset=" + logOffset)
        .then(function (resp) {
          return resp.json();
        })
        .then(function (data) {
          if (data.logs && data.logs.length > 0) {
            data.logs.forEach(function (entry) {
              var tag = entry.source === "VM" ? "[VM] " : "";
              _log(tag + entry.message, _levelToTipo(entry.level));
            });
            logOffset = data.offset;
          }

          if (data.status && data.status !== "running") {
            clearInterval(pollInterval);
            pollInterval = null;

            fetch("/api/protocolar/status/" + jobId)
              .then(function (r) {
                return r.json();
              })
              .then(function (statusData) {
                if (statusData.status === "success") {
                  _setProgress(100, "Concluído ✔");
                  _setExecStatus("Protocolo executado com sucesso.", "success");
                  _log("✔ Scrapper finalizado com sucesso.", "success");
                  _resetFormulario();
                } else if (statusData.status === "cancelled") {
                  _hideProgress();
                  _setExecStatus("Cancelado pelo usuário.", "warn");
                  _log("Job cancelado.", "warn");
                } else {
                  _hideProgress();
                  var errorMsg =
                    statusData.result && statusData.result.error
                      ? statusData.result.error
                      : "Erro desconhecido.";
                  _setExecStatus("Erro: " + errorMsg, "error");
                  _log("Erro: " + errorMsg, "error");
                }
                _unlockUI();
                currentJobId = null;
              });
          }
        })
        .catch(function () {
          /* ignorar erros de polling */
        });
    }, 2000);
  }

  function _levelToTipo(level) {
    switch ((level || "").toUpperCase()) {
      case "ERROR":
        return "error";
      case "WARN":
        return "warn";
      case "SUCCESS":
        return "success";
      default:
        return "info";
    }
  }

  function _handleFinalResult(result) {
    if (result.success) {
      _setProgress(100, "Concluído ✔");
      _setExecStatus("Protocolo executado com sucesso.", "success");
      _log(result.message || "Scrapper finalizado.", "success");
      _resetFormulario();
    } else {
      _hideProgress();
      _setExecStatus(
        "Erro: " + (result.error || "Resposta inesperada."),
        "error",
      );
      _log("Erro: " + (result.error || result.message || "Falha."), "error");
    }
    if (Array.isArray(result.logs))
      result.logs.forEach(function (l) {
        _log(l, "info");
      });
    _unlockUI();
  }

  function _unlockUI() {
    var btn = document.getElementById("btnProtocolarDER");
    var btnCancel = document.getElementById("btnCancelarDER");
    if (btn) btn.disabled = false;
    if (btnCancel) btnCancel.style.display = "none";
  }

  // =====================================================================
  // LIMPEZA PÓS-EXECUÇÃO
  // =====================================================================

  function _resetFormulario() {
    // Limpar campos de texto (rodovia e municipio removidos da interface)
    [
      "pf-ns",
      "pf-objetivo",
      "pf-largura",
      "pf-fuso",
      "pf-utm-e",
      "pf-utm-n",
      "pf-latitude",
      "pf-longitude",
      "pf-fuso-b",
      "pf-utm-e-b",
      "pf-utm-n-b",
      "pf-latitude-b",
      "pf-longitude-b",
      "pf-km-inicial",
      "pf-km-final",
    ].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.value = "";
    });

    ["pf-posicao", "pf-tipo"].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.value = "";
    });

    var pista = document.getElementById("pf-pista-lado");
    if (pista && !pista.disabled) pista.value = "";

    var qtdT = document.getElementById("pf-qtd-transversais");
    var qtdL = document.getElementById("pf-qtd-longitudinais");
    if (qtdT) qtdT.value = "0";
    if (qtdL) qtdL.value = "0";
    var dynamic = document.getElementById("pf-combinada-dynamic");
    if (dynamic) dynamic.innerHTML = "";

    anexosSeparados = {
      art: [],
      cnpj: [],
      contrato: [],
      cronograma: [],
      identificacao: [],
      estatuto: [],
      sinalizacao: [],
      requerimento: [],
      ocupacao: [],
    };

    [
      "art",
      "cnpj",
      "contrato",
      "cronograma",
      "identificacao",
      "estatuto",
      "sinalizacao",
      "requerimento",
      "ocupacao",
    ].forEach(function (field) {
      var ul = document.getElementById(field + "List");
      if (ul) ul.innerHTML = "";
      var zone = document.getElementById(field + "DropZone");
      if (zone) {
        var textEl = zone.querySelector(".dz-text");
        if (textEl) textEl.textContent = "Arraste ou clique";
      }
    });

    _log("Formulário limpo. Pronto para novo protocolo.", "info");
  }

  // ─────────────────────────────────────────────────────────────────
  // Helpers: logs / progresso
  // ─────────────────────────────────────────────────────────────────

  function _log(msg, tipo) {
    if (!tipo) tipo = "info";
    var c = document.getElementById("protocolar-logs");
    if (!c) return;
    var d = document.createElement("div");
    d.className = "scrapper-log-entry scrapper-log-" + tipo;
    var ts = document.createElement("span");
    ts.className = "scrapper-log-timestamp";
    ts.textContent = "[" + new Date().toTimeString().substring(0, 8) + "]";
    d.appendChild(ts);

    if (msg.indexOf("[VM]") === 0) {
      var tag = document.createElement("span");
      tag.className = "scrapper-log-tag-vm";
      tag.textContent = "VM";
      d.appendChild(document.createTextNode(" "));
      d.appendChild(tag);
      msg = msg.replace("[VM] ", "");
    }

    d.appendChild(document.createTextNode(" " + msg));
    c.appendChild(d);
    c.scrollTop = c.scrollHeight;
  }

  function _bindBtnLimparLogs() {
    var btn = document.getElementById("btnLimparLogsProtocolar");
    if (btn)
      btn.addEventListener("click", function () {
        var c = document.getElementById("protocolar-logs");
        if (c) {
          c.innerHTML = "";
          _log("Logs limpos.", "info");
        }
      });
  }

  function _setProgress(pct, texto) {
    var s = document.getElementById("protocolar-progress-section");
    var f = document.getElementById("protocolar-progress-fill");
    var l = document.getElementById("protocolar-progress-text");
    if (s) s.style.display = "block";
    if (f) f.style.width = pct + "%";
    if (l) l.textContent = texto;
  }

  function _hideProgress() {
    var s = document.getElementById("protocolar-progress-section");
    if (s) s.style.display = "none";
  }

  function _setExecStatus(msg, tipo) {
    var el = document.getElementById("protocolar-exec-status");
    if (!el) return;
    el.textContent = msg;
    el.className = "protocolar-exec-status protocolar-exec-status-" + tipo;
  }

  // ─────────────────────────────────────────────────────────────────
  document.addEventListener("DOMContentLoaded", init);
  window.protocolarDER = { init: init, utmToLatLon: utmToLatLon };
})();
