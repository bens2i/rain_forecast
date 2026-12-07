/**
 * Closed bilingual dictionary ('pt-BR' and 'en-US').
 * Key parity and non-empty values are enforced by tests/i18n.test.js.
 */

export const translations = Object.freeze({
  'pt-BR': Object.freeze({
    'app.title': 'Previsão de Chuva — 15 Dias',
    'app.subtitle': 'Comparação de modelos determinísticos, ensembles e verificação histórica (Open-Meteo)',
    'app.footer': 'Dados meteorológicos fornecidos por Open-Meteo (CC BY 4.0).',

    'lang.toggleAriaLabel': 'Alternar idioma da interface',
    'lang.ptBR': 'PT-BR',
    'lang.enUS': 'EN-US',

    'search.sectionTitle': 'Selecionar Cidade',
    'search.label': 'Buscar cidade',
    'search.placeholder': 'Digite o nome da cidade...',
    'search.hint': 'Digite ao menos 2 caracteres para ver sugestões em tempo real.',
    'search.loading': 'Buscando cidades...',
    'search.noResults': 'Nenhuma cidade encontrada para "{query}".',
    'search.clear': 'Limpar busca',
    'search.suggestionsAriaLabel': 'Sugestões de cidades',

    'city.sectionTitle': 'Localidade Selecionada',
    'city.emptyState': 'Nenhuma cidade selecionada. Use o campo acima para pesquisar.',
    'city.stateLabel': 'Estado / Região',
    'city.countryLabel': 'País',
    'city.coordinatesLabel': 'Coordenadas',
    'city.timezoneLabel': 'Fuso Horário',
    'city.notAvailable': 'Não informado',
    'city.coordNorth': 'N',
    'city.coordSouth': 'S',
    'city.coordEast': 'L',
    'city.coordWest': 'O',

    'error.bannerTitle': 'Não foi possível concluir a requisição',
    'error.network': 'Falha de conexão com a Open-Meteo. Verifique sua internet e tente novamente.',
    'error.rateLimit': 'Limite temporário de requisições da Open-Meteo atingido (HTTP 429). Aguarde alguns segundos e tente novamente.',
    'error.http': 'A API Open-Meteo retornou erro HTTP {status}.',
    'error.invalidData': 'Os dados recebidos da API estão incompletos ou em formato inválido.',
    'error.retry': 'Tentar novamente',

    'section.globeTitle': 'Globo 3D — Intensidade de Chuva',
    'section.globePlaceholder': 'A visualização em globo 3D com animação temporal será ativada nas Fases 5 e 6.',
    'section.forecastTitle': 'Previsão de Chuva — Próximos 15 Dias',
    'section.forecastPlaceholder': 'Os gráficos de pluma, chuva acumulada e tabela de consenso serão ativados nas Fases 2 e 3.',
    'section.scorecardTitle': 'Verificação Histórica — Placar dos Modelos (30 Dias)',
    'section.scorecardPlaceholder': 'O placar de acerto (MAE, Viés e Dia Chuvoso para D-1, D-3 e D-5) será ativado na Fase 4.',
  }),

  'en-US': Object.freeze({
    'app.title': 'Rain Forecast — 15 Days',
    'app.subtitle': 'Deterministic models, ensemble plumes, and historical verification (Open-Meteo)',
    'app.footer': 'Weather data provided by Open-Meteo (CC BY 4.0).',

    'lang.toggleAriaLabel': 'Switch interface language',
    'lang.ptBR': 'PT-BR',
    'lang.enUS': 'EN-US',

    'search.sectionTitle': 'Select City',
    'search.label': 'Search city',
    'search.placeholder': 'Type a city name...',
    'search.hint': 'Type at least 2 characters to see real-time suggestions.',
    'search.loading': 'Searching cities...',
    'search.noResults': 'No cities found for "{query}".',
    'search.clear': 'Clear search',
    'search.suggestionsAriaLabel': 'City suggestions',

    'city.sectionTitle': 'Selected Location',
    'city.emptyState': 'No city selected yet. Use the search field above to find one.',
    'city.stateLabel': 'State / Region',
    'city.countryLabel': 'Country',
    'city.coordinatesLabel': 'Coordinates',
    'city.timezoneLabel': 'Timezone',
    'city.notAvailable': 'Not available',
    'city.coordNorth': 'N',
    'city.coordSouth': 'S',
    'city.coordEast': 'E',
    'city.coordWest': 'W',

    'error.bannerTitle': 'Could not complete the request',
    'error.network': 'Connection to Open-Meteo failed. Check your internet connection and try again.',
    'error.rateLimit': 'Open-Meteo temporary rate limit reached (HTTP 429). Wait a few seconds and try again.',
    'error.http': 'Open-Meteo API returned HTTP error {status}.',
    'error.invalidData': 'The data returned by the API is incomplete or in an invalid format.',
    'error.retry': 'Try again',

    'section.globeTitle': '3D Globe — Rainfall Intensity',
    'section.globePlaceholder': 'The 3D globe visualization with temporal animation will be enabled in Phases 5 and 6.',
    'section.forecastTitle': 'Rain Forecast — Next 15 Days',
    'section.forecastPlaceholder': 'Plume charts, cumulative rainfall, and consensus probability table will be enabled in Phases 2 and 3.',
    'section.scorecardTitle': 'Historical Verification — Model Scorecard (30 Days)',
    'section.scorecardPlaceholder': 'The model accuracy scorecard (MAE, Bias, and Rain-Day Accuracy for D-1, D-3, D-5) will be enabled in Phase 4.',
  }),
});
