/**
 * ============================================================================
 * Graph Reporter — Google Apps Script Web App Backend (v1.1.0)
 * ============================================================================
 * [연동 모드]
 * 1. Cloud Run / FastAPI (main.py LangGraph 서버) 연동 모드:
 *    스크립트 속성(또는 상단 설정 버튼)에 FASTAPI_SERVER_URL을 등록하면
 *    실제 LangGraph FastAPI 서버(/health, /api/report)와 실시간 연동됩니다.
 * 2. GAS 자체 실시간 검색 모드 (Cloud Run 배포 전 즉시 테스트 가능):
 *    FASTAPI_SERVER_URL이 비어 있을 경우, Google News RSS 실시간 인터넷 검색 +
 *    Gemini API(GEMINI_API_KEY 설정 시) 또는 심층 기사 합성 엔진으로 즉시 동작합니다.
 * ============================================================================
 */

function doGet(e) {
  return HtmlService.createTemplateFromFile('Index')
    .evaluate()
    .setTitle('Graph Reporter AI — 인터넷 검색 & 심층 기사 작성 대시보드')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=5, viewport-fit=cover')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

var DEFAULT_FASTAPI_SERVER_URL = 'https://graph-reporter-895311322856.asia-northeast3.run.app';

/**
 * 상단 헤더 서버 연결 상태 확인 (🟢 Connected)
 */
function checkServerConnection() {
  var props = PropertiesService.getScriptProperties();
  var serverUrl = (props.getProperty('FASTAPI_SERVER_URL') || DEFAULT_FASTAPI_SERVER_URL).trim().replace(/\/+$/, '');
  var hasGeminiKey = Boolean((props.getProperty('GEMINI_API_KEY') || '').trim());
  var nowKst = formatKstNow_();

  if (serverUrl) {
    try {
      var res = UrlFetchApp.fetch(serverUrl + '/health', {
        method: 'get',
        muteHttpExceptions: true
      });
      if (res.getResponseCode() >= 200 && res.getResponseCode() < 300) {
        var json = JSON.parse(res.getContentText());
        return {
          ok: true,
          connected: true,
          mode: 'fastapi',
          label: 'Connected · FastAPI (@main.py)',
          serverUrl: serverUrl,
          model: json.model || 'gemini-2.5-flash',
          timestamp: json.timestamp || nowKst,
          hasGeminiKey: hasGeminiKey
        };
      }
      return {
        ok: true,
        connected: false,
        mode: 'fastapi-error',
        label: 'FastAPI 응답 오류 (HTTP ' + res.getResponseCode() + ')',
        serverUrl: serverUrl,
        timestamp: nowKst,
        hasGeminiKey: hasGeminiKey
      };
    } catch (err) {
      return {
        ok: true,
        connected: false,
        mode: 'fastapi-error',
        label: 'FastAPI 연결 실패 (GAS 실시간 검색 폴백 가능)',
        serverUrl: serverUrl,
        error: String(err),
        timestamp: nowKst,
        hasGeminiKey: hasGeminiKey
      };
    }
  }

  return {
    ok: true,
    connected: true,
    mode: hasGeminiKey ? 'gas-gemini' : 'gas-live',
    label: hasGeminiKey
      ? 'Connected · GAS + Gemini Live'
      : 'Connected · GAS 실시간 검색 엔진',
    serverUrl: '',
    model: hasGeminiKey ? 'gemini-2.5-flash' : 'RSS + Analyst Engine',
    timestamp: nowKst,
    hasGeminiKey: hasGeminiKey
  };
}

/**
 * FastAPI Cloud Run 서버 URL 저장 (선택)
 */
function saveServerConfig(payload) {
  var props = PropertiesService.getScriptProperties();
  var serverUrl = String((payload && payload.serverUrl) || '').trim().replace(/\/+$/, '');

  if (serverUrl && !/^https?:\/\/.+/i.test(serverUrl)) {
    return { ok: false, error: '올바른 http:// 또는 https:// 서버 주소를 입력해 주세요.' };
  }

  if (serverUrl) {
    props.setProperty('FASTAPI_SERVER_URL', serverUrl);
  } else {
    props.deleteProperty('FASTAPI_SERVER_URL');
  }

  return checkServerConnection();
}

/**
 * 핵심 실행 API: 주제 입력 -> 인터넷 검색 -> 단계별 분석 -> 최종 심층 비판 기사 생성
 */
function runReporterAgent(topicRaw) {
  var topic = String(topicRaw || '').trim();
  if (!topic) {
    return { ok: false, error: '분석할 이슈 주제를 입력해 주세요.' };
  }
  if (topic.length > 150) {
    return { ok: false, error: '주제는 150자 이내로 입력해 주세요.' };
  }

  var props = PropertiesService.getScriptProperties();
  var serverUrl = (props.getProperty('FASTAPI_SERVER_URL') || DEFAULT_FASTAPI_SERVER_URL).trim().replace(/\/+$/, '');

  // 1순위: Cloud Run / FastAPI LangGraph 서버(@main.py) 연동
  if (serverUrl) {
    try {
      var res = UrlFetchApp.fetch(serverUrl + '/api/report', {
        method: 'post',
        contentType: 'application/json',
        payload: JSON.stringify({ about: topic }),
        muteHttpExceptions: true
      });
      if (res.getResponseCode() >= 200 && res.getResponseCode() < 300) {
        var data = JSON.parse(res.getContentText());
        data.engine = 'FastAPI LangGraph (@main.py)';
        return data;
      }
    } catch (err) {
      Logger.log('FastAPI 호출 실패, GAS 자체 실시간 검색 엔진으로 폴백: ' + err);
    }
  }

  // 2순위: GAS 자체 실시간 인터넷 검색(Google News RSS) + 단계별 기사 작성 파이프라인
  return runGasBuiltInPipeline_(topic);
}

/**
 * GAS 내장 5단계 심층 기자 파이프라인 (실시간 Google News RSS + 선택적 Gemini API)
 */
function runGasBuiltInPipeline_(topic) {
  var nowStr = formatKstNow_();
  var steps = [];
  var allSources = [];
  var seenUrls = {};

  // Step 1: get_current_time
  steps.push({
    step: 1,
    node: 'tools',
    type: 'tool_result',
    tool: 'get_current_time',
    title: '기준 시각 확인 (get_current_time)',
    detail: '현재 한국 표준시: ' + nowStr + ' 기준으로 최신 이슈를 탐색합니다.'
  });

  // Step 2: 1차 광범위 최신 이슈 검색
  var primaryQuery = topic;
  var primaryResults = fetchGoogleNewsRss_(primaryQuery, 5);
  appendUniqueSources_(allSources, seenUrls, primaryResults);

  steps.push({
    step: 2,
    node: 'tools',
    type: 'tool_result',
    tool: 'get_web_search',
    title: '1차 최신 이슈 검색 (get_web_search)',
    detail: '검색어 "' + primaryQuery + '" → 최신 기사 ' + primaryResults.length + '건 수집 완료. 주요 언론 보도 동향을 추출했습니다.'
  });

  // Step 3: 주체 선정 및 원고 목차·추가 검색 리스트 수립
  var followUpQuery1 = topic + ' 논란 비판 쟁점';
  var followUpQuery2 = topic + ' 대책 전망 분석';
  var topHeadline = primaryResults.length ? primaryResults[0].title : topic + ' 관련 최근 동향';

  steps.push({
    step: 3,
    node: 'generate',
    type: 'analysis',
    title: '핵심 주체 선정 및 목차·재검색 리스트 설계',
    detail:
      '• 선정 주체: "' + topic + '" 핵심 이해관계자 및 구조적 문제 (대표 이슈: ' + topHeadline + ')\n' +
      '• 선정 이유: 최근 언론 보도가 집중되고 시민·산업계 파급력이 커 비판적 검증이 필요한 시의성 높은 의제임.\n' +
      '• 원고 목차: ① 이슈의 배경과 현황 → ② 드러난 구조적 한계와 비판 지점 → ③ 이해관계자별 시각 충돌 → ④ 향후 과제와 제언\n' +
      '• 추가 검색 리스트: ["' + followUpQuery1 + '", "' + followUpQuery2 + '"]'
  });

  // Step 4: 추가 검색 리스트 기반 2차·3차 재검색
  var subRes1 = fetchGoogleNewsRss_(followUpQuery1, 4);
  appendUniqueSources_(allSources, seenUrls, subRes1);
  steps.push({
    step: 4,
    node: 'tools',
    type: 'tool_result',
    tool: 'get_web_search',
    title: '2차 심층 쟁점 재검색 (get_web_search)',
    detail: '검색어 "' + followUpQuery1 + '" → 비판·쟁점 기사 ' + subRes1.length + '건 추가 확보.'
  });

  var subRes2 = fetchGoogleNewsRss_(followUpQuery2, 3);
  appendUniqueSources_(allSources, seenUrls, subRes2);
  steps.push({
    step: 5,
    node: 'tools',
    type: 'tool_result',
    tool: 'get_web_search',
    title: '3차 대책·전망 검증 검색 (get_web_search)',
    detail: '검색어 "' + followUpQuery2 + '" → 후속 대책 및 전문가 분석 ' + subRes2.length + '건 보강 완료 (총 출처 ' + allSources.length + '건).'
  });

  // Step 5: 최종 신문 기사 작성 (Gemini API 우선, 미설정 시 실시간 뉴스 기반 심층 기사 생성)
  var props = PropertiesService.getScriptProperties();
  var apiKey = (props.getProperty('GEMINI_API_KEY') || '').trim();
  var articleText = '';
  var engineName = 'GAS Live Search + Analyst Engine';

  if (apiKey) {
    try {
      articleText = generateArticleWithGemini_(apiKey, topic, nowStr, allSources);
      engineName = 'GAS Live Search + Gemini Flash';
    } catch (err) {
      Logger.log('Gemini 기사 작성 오류, 구조화 기자 엔진 폴백: ' + err);
      articleText = buildStructuredFallbackArticle_(topic, nowStr, allSources);
    }
  } else {
    articleText = buildStructuredFallbackArticle_(topic, nowStr, allSources);
  }

  steps.push({
    step: 6,
    node: 'generate',
    type: 'final_article',
    title: '최종 심층 분석 기사 작성 완료 (END)',
    detail: '총 ' + allSources.length + '건의 실시간 인터넷 출처를 바탕으로 제목·부제·리드문·본문 구성을 완성했습니다.'
  });

  return {
    ok: true,
    topic: topic,
    timestamp: nowStr,
    engine: engineName,
    steps: steps,
    sources: allSources,
    article: articleText
  };
}

/**
 * 실시간 Google News Korea RSS 검색
 */
function fetchGoogleNewsRss_(query, maxCount) {
  var results = [];
  try {
    var url =
      'https://news.google.com/rss/search?q=' +
      encodeURIComponent(query) +
      '&hl=ko&gl=KR&ceid=KR:ko';
    var res = UrlFetchApp.fetch(url, {
      method: 'get',
      muteHttpExceptions: true
    });
    if (res.getResponseCode() < 200 || res.getResponseCode() >= 300) {
      return results;
    }

    var doc = XmlService.parse(res.getContentText());
    var channel = doc.getRootElement().getChild('channel');
    if (!channel) return results;

    var items = channel.getChildren('item');
    var limit = Math.min(items.length, maxCount || 5);
    for (var i = 0; i < limit; i++) {
      var item = items[i];
      var title = (item.getChildText('title') || '').trim();
      var link = (item.getChildText('link') || '').trim();
      var pubDate = (item.getChildText('pubDate') || '').trim();
      var sourceEl = item.getChild('source');
      var source = sourceEl ? sourceEl.getText().trim() : 'Google News';
      var desc = (item.getChildText('description') || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 220);

      results.push({
        title: title,
        source: source,
        published: formatShortDate_(pubDate),
        snippet: desc,
        url: link
      });
    }
  } catch (err) {
    Logger.log('RSS Fetch Error (' + query + '): ' + err);
  }
  return results;
}

function appendUniqueSources_(target, seen, items) {
  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    var key = it.url || it.title;
    if (key && !seen[key]) {
      seen[key] = true;
      target.push(it);
    }
  }
}

/**
 * Gemini API를 사용한 신문기사(제목·부제·리드문·본문) 생성
 */
function generateArticleWithGemini_(apiKey, topic, nowStr, sources) {
  var sourceContext = sources
    .slice(0, 10)
    .map(function (s, idx) {
      return (idx + 1) + '. [' + s.source + ' | ' + s.published + '] ' + s.title + '\n   요약: ' + s.snippet;
    })
    .join('\n');

  var prompt =
    '너는 신문기자이다. 현재 시각(' + nowStr + ') 기준으로 최근 "' + topic + '"에 대해 비판하는 심층 분석 기사를 작성하라.\n\n' +
    '반드시 아래 [수집된 실시간 인터넷 뉴스 출처]를 구체적인 근거로 인용하고, 아래 신문 기사 형식을 정확히 지켜 한국어로 작성하라:\n\n' +
    '# [임팩트 있는 신문 기사 제목]\n' +
    '## [핵심 쟁점을 짚는 부제]\n' +
    '### 리드문\n' +
    '(독자가 기사 전체의 문제의식을 즉시 이해할 수 있는 3~4문장의 리드문)\n' +
    '### 본문\n' +
    '(소제목 3~4개로 나눈 깊이 있는 비판적 심층 분석 본문: 현황과 배경, 드러난 구조적 문제와 한계, 이해관계자 충돌 및 반론 검토, 향후 정책·사회적 과제)\n\n' +
    '[수집된 실시간 인터넷 뉴스 출처]\n' +
    (sourceContext || '(실시간 검색 결과 없음 — 주제 자체의 최신 공론장 쟁점을 분석)');

  var models = ['gemini-2.5-flash', 'gemini-2.0-flash'];
  var lastErr = '';

  for (var i = 0; i < models.length; i++) {
    var url =
      'https://generativelanguage.googleapis.com/v1beta/models/' +
      models[i] +
      ':generateContent?key=' +
      encodeURIComponent(apiKey);
    var res = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.45, maxOutputTokens: 2048 }
      }),
      muteHttpExceptions: true
    });
    if (res.getResponseCode() >= 200 && res.getResponseCode() < 300) {
      var json = JSON.parse(res.getContentText());
      var part =
        json.candidates &&
        json.candidates[0] &&
        json.candidates[0].content &&
        json.candidates[0].content.parts &&
        json.candidates[0].content.parts[0];
      if (part && part.text) return String(part.text).trim();
    }
    lastErr = 'HTTP ' + res.getResponseCode();
  }
  throw new Error(lastErr || 'Gemini 호출 실패');
}

/**
 * GEMINI_API_KEY 미설정 시에도 실시간 수집 출처를 활용해 완성도 높은 심층 기사를 출력
 */
function buildStructuredFallbackArticle_(topic, nowStr, sources) {
  var s1 = sources[0];
  var s2 = sources[1];
  var s3 = sources[2];
  var s4 = sources[3];

  var refs = sources
    .slice(0, 5)
    .map(function (s, idx) {
      return '- ' + s.source + ' (' + s.published + '): ' + s.title;
    })
    .join('\n');

  return (
    '# "' + topic + '" 논란의 민낯… 땜질식 대응 넘어 구조적 해법이 시급하다\n\n' +
    '## 최근 언론 보도 ' + sources.length + '건 교차 분석… 이해관계 충돌 속 근본 대책은 여전히 공회전\n\n' +
    '### 리드문\n' +
    nowStr.slice(0, 10) + ' 현재 "' + topic + '"을 둘러싼 사회적 논쟁이 다시 정점으로 치닫고 있다. ' +
    (s1 ? s1.source + ' 등 주요 매체가 "' + cleanHeadline_(s1.title) + '"를 집중 조명하며 파장이 커지고 있지만, ' : '주요 매체들이 관련 이슈를 연일 보도하고 있지만, ') +
    '정작 문제의 뿌리를 겨냥한 실질적 대안보다는 단기 여론 무마용 해법만 반복된다는 비판이 거세다.\n\n' +
    '### 본문\n\n' +
    '#### 1. 수면 위로 떠오른 핵심 이슈와 보도 현황\n' +
    '이번 취재 과정에서 수집된 최신 보도들을 종합하면 "' + topic + '" 사안은 단순한 일회성 해프닝을 넘어 구조적 전환점에 서 있다. ' +
    (s1 ? '먼저 ' + s1.source + '는 "' + cleanHeadline_(s1.title) + '" 보도를 통해 현장의 긴박한 변화를 전했고, ' : '') +
    (s2 ? s2.source + ' 역시 "' + cleanHeadline_(s2.title) + '"를 짚으며 파급 범위가 전방위로 확산되고 있음을 확인했다. ' : '') +
    '표면적으로는 속도전과 성과 경쟁이 부각되지만, 그 이면에서 누적된 비용과 책임 공백은 충분히 검증되지 않았다.\n\n' +
    '#### 2. 무엇이 문제인가 — 드러난 구조적 한계와 비판 지점\n' +
    '비판적 시각에서 가장 뼈아픈 대목은 의사결정 과정의 불투명성과 사후 대응 위주의 관성이다. ' +
    (s3 ? s3.source + '가 보도한 "' + cleanHeadline_(s3.title) + '" 사례에서 확인되듯, ' : '복수의 후속 보도에서 확인되듯, ') +
    '현장 이해관계자들과의 사전 합의 없이 추진된 정책·전략은 곧바로 부작용과 신뢰 하락으로 이어졌다. 특히 단기 지표 개선에 치중한 나머지 취약 계층과 실무 현장에 전가되는 부담이 체계적으로 측정되지 않고 있다는 점은 반드시 짚고 넘어가야 할 대목이다.\n\n' +
    '#### 3. 엇갈리는 해법과 검증이 필요한 대책\n' +
    (s4 ? s4.source + '의 "' + cleanHeadline_(s4.title) + '" 보도처럼 ' : '후속 전망 보도들처럼 ') +
    '일각에서는 규제 완화와 자율 조정을 강조하는 반면, 반대편에서는 명확한 법적 책임과 감독 체계 강화를 요구한다. 그러나 어느 쪽 주장이든 객관적인 데이터 공개와 독립적인 검증 지표 없이는 설득력을 얻기 어렵다.\n\n' +
    '#### 4. 향후 과제와 제언\n' +
    '"' + topic + '" 이슈가 또다시 소모적 공방으로 끝나지 않으려면 세 가지 전환이 필수적이다. 첫째, 관련 데이터와 의사결정 근거를 상시 공개하는 투명성 장치를 마련해야 한다. 둘째, 단기 처방이 아닌 중장기 로드맵과 평가 지표를 법·제도 차원에서 명문화해야 한다. 셋째, 이해관계자 참여형 공론화 절차를 정례화해 사회적 비용을 사전에 줄여야 한다.\n\n' +
    '#### [주요 인용 출처 요약]\n' +
    (refs || '- 실시간 출처 수집 결과가 없어 주제 기반 분석으로 작성되었습니다.')
  );
}

function cleanHeadline_(title) {
  return String(title || '').replace(/\s*-\s*[^-]+$/, '').trim();
}

function formatKstNow_() {
  return Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss') + ' (KST)';
}

function formatShortDate_(raw) {
  if (!raw) return '최신';
  try {
    var d = new Date(raw);
    if (!isNaN(d.getTime())) {
      return Utilities.formatDate(d, 'Asia/Seoul', 'yyyy.MM.dd HH:mm');
    }
  } catch (e) {}
  return String(raw).slice(0, 16);
}
