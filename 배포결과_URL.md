# Graph Reporter AI — 배포 완료 정보

- **배포 일시**: 2026-12-17
- **프로젝트 폴더**: `AI_deep_class/graph_reporter`
- **Deployment ID**: `AKfycbz9sknHsnfCh9DSs_Iju8WtihYaYHlCJS0XjwsYEdD-c_H9lU4Tq3mqvQMjTmnoLc10` (`@1`)
- **Script ID**: `1-3C3XdOAQ2clnHM163tvdbSJKkorJutbxV7wqo1ZNGm-izahD3LF_8bA`

## 최종 웹앱 접속 URL (GAS URL)
https://script.google.com/macros/s/AKfycbz9sknHsnfCh9DSs_Iju8WtihYaYHlCJS0XjwsYEdD-c_H9lU4Tq3mqvQMjTmnoLc10/exec

## Apps Script 편집기 URL
https://script.google.com/d/1-3C3XdOAQ2clnHM163tvdbSJKkorJutbxV7wqo1ZNGm-izahD3LF_8bA/edit

## 사용 및 연동 안내
1. **최초 1회 권한 승인**: 편집기 또는 배포 URL 최초 실행 시 외부 요청(`UrlFetchApp`) 권한 검토(고급 → 안전하지 않은 페이지로 이동 → 허용)를 완료하면 외부에서도 정상 동작합니다.
2. **지금 바로 테스트 가능**: Cloud Run 배포 전에도 GAS 자체 실시간 Google News RSS 검색 + 단계별 기사 작성 엔진으로 즉시 동작합니다. (스크립트 속성에 `GEMINI_API_KEY`를 추가하면 Gemini Flash로 기사 작성 품질이 더 높아집니다.)
3. **다음 주 Cloud Run(`main.py`) 배포 후 연동**: 웹앱 상단 **[⚙️ @main.py 서버 설정]** 버튼에 Cloud Run URL을 입력하면 FastAPI + LangGraph 서버와 바로 연결됩니다.
