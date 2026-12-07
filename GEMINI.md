# GEMINI.md — Painel Web de Previsão e Verificação de Chuva (15 Dias)

## 1. Objetivo e Escopo do Projeto

### Objetivo
Construir uma aplicação web **100% estática** (rodando inteiramente no navegador, compatível com abertura local e deploy no GitHub Pages), com suporte completo a **dois idiomas (`pt-BR` e `en-US`) alternáveis por um botão na página**, onde o usuário digita o nome de uma cidade com autocomplete e visualiza:
1. Previsão de chuva para os próximos **15 dias** comparando modelos determinísticos e ensembles.
2. Verificação histórica (**Chuva Realizada vs. Previsto**) dos últimos **30 dias consolidados**, com placar de erro por modelo e seletor de antecedência (**D-1, D-3, D-5**).
3. Um **Globo 3D animado** que foca na cidade escolhida e anima a intensidade de chuva dia a dia (tanto no modo Forecast quanto no modo Realizado).

### Fases de Entrega (Ordem Obrigatória)
- **Fase 1 — Base, Idiomas (PT-BR / EN-US) e Busca de Cidade:** Layout dark-mode responsivo, sistema de internacionalização (`pt-BR` e `en-US`) com botão de alternância no topo e persistência em `localStorage`, input de busca com autocomplete em tempo real via Open-Meteo Geocoding API (debounce 250ms, enviando o idioma ativo) e exibição de cidade/estado/país/coordenadas.
- **Fase 2 — Motor de Dados de Forecast (15 dias):** Cliente de API para coletar e normalizar precipitação diária de 15 dias dos modelos determinísticos e ensembles, com cache em `localStorage` (TTL de 6 horas por cidade).
- **Fase 3 — Gráficos e Tabela de Forecast:** Gráfico de pluma (*Fan Chart* P10–P90 + média dos ensembles + linhas determinísticas), gráfico de chuva acumulada em 15 dias e tabela diária com consenso de probabilidade (% de membros com chuva >= 1 mm e >= 5 mm), todos reagindo à troca de idioma sem recarregar a API.
- **Fase 4 — Chuva Realizada e Placar de Acerto:** Coleta da chuva realizada (ERA5-Land, janela de 30 dias encerrando em `hoje - 5 dias`) + previsões passadas (*Previous Runs API*) para `D-1`, `D-3` e `D-5`, cálculo de métricas (MAE, Viés e Taxa de Acerto de Dia Chuvoso) e renderização do Placar dos Modelos traduzido.
- **Fase 5 — Globo 3D + Animação do Forecast:** Integração do Globo 3D (`Globe.gl`) com rotação suave (*fly-to*) para a cidade selecionada, coluna/anel pulsante proporcional à chuva em mm e barra de controle temporal (Play/Pause/Slider) percorrendo os 15 dias previstos.
- **Fase 6 — Animação do Realizado no Globo + Acabamento:** Alternador no Globo 3D entre modo **Forecast (15 dias)** e **Realizado (30 dias)** sincronizado com os gráficos, revisão de traduções (`pt-BR` e `en-US`) e preparação final para publicação no GitHub Pages.

### Fora de Escopo
- Backend, banco de dados, servidor próprio ou rotinas agendadas (cron/GitHub Actions).
- Mapas globais de manchas de chuva em tempo real (tiles GRIB2/radar).
- Autenticação de usuários, chaves de API pagas ou APIs externas de tradução automática.

### Critério Objetivo de Sucesso
- Ao digitar qualquer cidade válida (ex.: "Indaiatuba"), o sistema exibe sugestões, carrega os 5 conjuntos de modelos sem erros no console, renderiza os gráficos, calcula o placar de acerto para D-1/D-3/D-5 e anima a chuva no globo 3D.
- Clicar no botão `PT-BR / EN-US` traduz imediatamente toda a interface (títulos, botões, legendas de gráficos, colunas de tabela, tooltips, avisos de erro e controles do globo) sem perder a cidade selecionada nem refazer chamadas de previsão.
- Todos os testes unitários das camadas de dados, métricas e paridade de traduções passam no PowerShell (`node --test`).

---

## 2. Ambiente, Agente e Stack Técnica

- **Sistema Operacional / Terminal:** Windows (PowerShell).
- **Agente Executor:** O próprio **Antigravity IDE/CLI** atua como agente executor do projeto. **Não** utilizar API do Gemini, SDK `google-genai` ou `GEMINI_API_KEY`.
- **Stack Frontend:** HTML5, CSS3 (variáveis CSS, tema escuro) e JavaScript puro (ES Modules nativos, sem bundler obrigatório).
- **Bibliotecas Permitidas (via CDN ou ESM):**
  - Gráficos: **Apache ECharts** (`echarts`) ou **Plotly.js** (escolher apenas uma e manter consistente; preferência: **ECharts** pela leveza).
  - Globo 3D: **Globe.gl** (`globe.gl` + `three`).
- **Testes:** Runner nativo do Node.js (`node --test` — requer Node.js 20+), testando módulos puros em `src/i18n/`, `src/services/` e `src/analytics/`.
- **Bibliotecas Proibidas:** Frameworks pesados (React, Angular, Vue), jQuery, bibliotecas de mapa pagas (Google Maps, Mapbox), bibliotecas pesadas de i18n externas e qualquer SDK de IA externa.

---

## 3. Arquitetura de Pastas e Módulos

```text
/
├── GEMINI.md
├── index.html                  # Página principal (layout, botão PT-BR/EN-US, containers de busca, globo, gráficos e placar)
├── styles/
│   └── main.css                # Tema escuro, grid responsivo, estilos de controles e tabela
├── src/
│   ├── main.js                 # Orquestrador da UI, eventos de busca, troca de cidade, troca de idioma e sincronização
│   ├── config.js               # Constantes fechadas (URLs Open-Meteo, lista de modelos, TTL de cache, idiomas)
│   ├── i18n/
│   │   ├── translations.js     # Dicionário fechado com todas as chaves em 'pt-BR' e 'en-US'
│   │   └── i18n.js             # Gerenciador de idioma ativo, função t(key, params), formatação de data/número e persistência
│   ├── services/
│   │   ├── cache.js            # Leitura/escrita em localStorage com expiração (TTL 6h)
│   │   ├── geocoding.js        # Autocomplete de cidades (Open-Meteo Geocoding API com parâmetro language)
│   │   ├── forecastApi.js      # Busca de modelos determinísticos e ensembles (15 dias)
│   │   └── historicalApi.js    # Busca de ERA5-Land (realizado) e Previous Runs (D-1, D-3, D-5)
│   ├── analytics/
│   │   ├── ensembleStats.js    # Cálculo de média, P10, P50, P90, acumulado e % de probabilidade
│   │   └── verification.js     # Cálculo de MAE, Viés (Bias) e Acerto Binário (chuva >= 1 mm)
│   └── ui/
│       ├── languageToggle.js   # Botão PT-BR / EN-US no cabeçalho e disparo de re-renderização da UI
│       ├── searchBox.js        # Componente de input com debounce (250ms) e dropdown de sugestões
│       ├── forecastCharts.js   # Gráfico de pluma (ensembles + determinísticos), acumulado e tabela
│       ├── scorecardView.js    # Placar de acerto dos modelos com seletor D-1 / D-3 / D-5
│       └── globeView.js        # Globo 3D (Globe.gl) com fly-to e player temporal (Forecast e Realizado)
└── tests/
    ├── i18n.test.js            # Testes de paridade de chaves entre pt-BR e en-US e fallback
    ├── ensembleStats.test.js   # Testes unitários de percentis, acumulado e consenso
    ├── verification.test.js    # Testes unitários de MAE, Viés e alinhamento de datas
    └── cache.test.js           # Testes unitários de expiração e serialização de cache
4. Contratos de Entrada e Saída (Schemas)
Encoding e Padrões
Todos os arquivos em UTF-8.

Datas armazenadas internamente no formato ISO YYYY-MM-DD; formatadas na exibição conforme o idioma ativo (DD/MM em pt-BR, MM/DD em en-US).

Precipitação sempre armazenada em milímetros (mm, tipo number, exibida com 1 casa decimal usando Intl.NumberFormat no locale ativo).

Coordenadas: latitude (-90 a 90) e longitude (-180 a 180).

Schema de Idioma (i18n)
Idiomas permitidos (lista fechada): pt-BR (padrão inicial) e en-US.

Chave de persistência: localStorage.getItem('rain_forecast_lang').

Contrato do dicionário (src/i18n/translations.js):

JSON
{
  "pt-BR": {
    "app.title": "Previsão de Chuva — 15 Dias",
    "search.placeholder": "Digite o nome da cidade..."
  },
  "en-US": {
    "app.title": "Rain Forecast — 15 Days",
    "search.placeholder": "Type a city name..."
  }
}
Schema de Cidade (CitySelection)
JSON
{
  "id": 3461335,
  "name": "Indaiatuba",
  "admin1": "São Paulo",
  "country": "Brazil",
  "latitude": -23.0903,
  "longitude": -47.2181,
  "timezone": "America/Sao_Paulo"
}
Schema Normalizado de Forecast Diário (DailyForecastSeries)
JSON
{
  "cityId": 3461335,
  "fetchedAt": "2026-12-07T12:00:00.000Z",
  "dates": ["2026-12-07", "...15 datas"],
  "deterministic": {
    "gfs": [0.0, 4.2],
    "ecmwf_ifs": [0.2, 5.1],
    "ecmwf_aifs": [0.0, 3.8]
  },
  "ensembles": {
    "gefs": {
      "mean": [0.5, 4.0],
      "p10": [0.0, 1.2],
      "p50": [0.2, 3.9],
      "p90": [1.5, 8.4],
      "prob1mm": [30, 85],
      "prob5mm": [5, 42]
    },
    "ecmwf_eps": {
      "mean": [0.4, 4.8],
      "p10": [0.0, 2.0],
      "p50": [0.3, 4.5],
      "p90": [1.2, 9.1],
      "prob1mm": [28, 90],
      "prob5mm": [4, 48]
    }
  }
}
Schema de Verificação (VerificationScorecard)
JSON
{
  "leadDays": 3,
  "startDate": "2026-11-02",
  "endDate": "2026-12-02",
  "dates": ["2026-11-02", "...30 datas"],
  "observedMm": [0.0, 12.4],
  "models": [
    {
      "modelKey": "ecmwf_ifs",
      "label": "ECMWF IFS",
      "mae": 2.1,
      "bias": -0.4,
      "rainDayAccuracyPct": 83.3,
      "predictedMm": [0.5, 10.2]
    }
  ]
}
5. Regras de Negócio e Listas Fechadas
Regras de Internacionalização (PT-BR / EN-US)
Zero texto solto na UI: Nenhum texto visível ao usuário deve ficar hardcoded em index.html ou nos módulos src/ui/*.js; todos devem vir de t('chave') ou atributo data-i18n="chave".

Botão de tradução: Posicionado no cabeçalho principal (PT-BR | EN-US), com estado visual claro do idioma ativo.

Efeito do clique: Atualiza document.documentElement.lang, salva em localStorage, traduz todos os nós [data-i18n] e [data-i18n-placeholder] e re-renderiza gráficos, tabela, placar e rótulos do globo usando os dados já carregados em memória (sem refazer requisições HTTP).

Geocoding: Enviar language=pt quando pt-BR estiver ativo e language=en quando en-US estiver ativo.

Lista Fechada de Modelos (Open-Meteo)
Não adicionar modelos fora desta lista sem solicitação explícita:

Determinísticos (Forecast API — https://api.open-meteo.com/v1/forecast):

gfs → modelo gfs_seamless

ecmwf_ifs → modelo ecmwf_ifs025

ecmwf_aifs → modelo ecmwf_aifs025_single

Ensembles (Ensemble API — https://ensemble-api.open-meteo.com/v1/ensemble):

gefs → modelo gfs_seamless

ecmwf_eps → modelo ecmwf_ifs025

Regras de Verificação Histórica (Fase 4)
Janela fechada: endDate = hoje - 5 dias (para respeitar o atraso de consolidação do ERA5-Land); startDate = endDate - 29 dias (total de 30 dias).

Fonte Realizada: Open-Meteo Archive API (https://archive-api.open-meteo.com/v1/archive) com daily=precipitation_sum (ERA5-Land).

Fonte Prevista Passada: Open-Meteo Previous Runs API (https://previous-runs-api.open-meteo.com/v1/forecast).

Antecedências permitidas (lista fechada): 1 (D-1), 3 (D-3) e 5 (D-5).

Fórmulas obrigatórias:

MAE = média de |previsto_i - realizado_i| nos dias com ambos os valores válidos (não nulos).

Bias (Viés) = média de (previsto_i - realizado_i). Positivo = modelo superestima chuva; negativo = subestima.

rainDayAccuracyPct = percentual de dias em que (previsto_i >= 1.0) === (realizado_i >= 1.0).

Ordenação do Placar: Ordenar modelos por menor MAE (melhor primeiro).

Regras do Globo 3D (Fases 5 e 6)
Caminho A: Renderizar coluna 3D + anel pulsante na coordenada da cidade.

Altura e cor da coluna proporcionais à precipitação do dia selecionado na barra temporal:

0 mm (seco): marcador discreto cinza/azul-claro.

0.1 a 4.9 mm (fraca): azul.

5.0 a 19.9 mm (moderada): ciano/verde-água.

>= 20.0 mm (forte): amarelo/laranja/vermelho.

6. Validações Obrigatórias e Tratamento de Erros
Paridade de Traduções (tests/i18n.test.js): Validar automaticamente que o conjunto de chaves de pt-BR e en-US em src/i18n/translations.js é estritamente idêntico e que nenhum valor é string vazia.

Validação de Arrays: Antes de plotar ou calcular métricas, verificar se dates.length === series.length. Se divergir, lançar erro explícito e exibir mensagem amigável traduzida na UI — nunca preencher com zeros inventados.

Valores Nulos / Indisponíveis: Se um modelo específico retornar null ou falhar na API (ex.: AIFS sem histórico completo em Previous Runs para alguma data), não quebrar o painel: ignorar apenas os dias null no cálculo daquele modelo e exibir aviso discreto traduzido.

Fallback de Rede: Em caso de erro HTTP ou limite de requisições (HTTP 429), exibir banner claro no idioma ativo com botão "Tentar novamente" / "Try again".

Validação Matemática em Testes:

p10 <= p50 <= p90 sempre verdadeiro para qualquer conjunto de membros.

0 <= prob1mm <= 100 e prob5mm <= prob1mm.

Acumulado no dia k igual à soma dos dias 0..k com tolerância < 0.001.

MAE >= 0 sempre verdadeiro.

7. Guardrails, Git e Proibições para o Agente
Segurança: Nunca inserir chaves de API, tokens ou credenciais no código. Manter .gitignore ignorando node_modules/, .env e arquivos temporários.

Escopo Estrito: Não alterar arquivos fora da fase atual nem refatorar código já aprovado sem necessidade.

Execução Incremental e Commit Obrigatório:

Implementar uma fase/módulo por vez, respeitando estritamente a ordem das Fases 1 a 6.

Ao concluir cada módulo com lógica de negócio (src/i18n/*, src/analytics/*, src/services/*), rodar node --test no PowerShell.

Assim que os testes passarem com 100% de sucesso, executar imediatamente git add . e git commit -m "feat(fase-X): <descrição objetiva>" antes de avançar para o próximo módulo ou fase.

Nunca pular testes nem fazer commit com testes falhando.