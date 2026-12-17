# Graph Reporter AI — 전체 배포 완료 정보 (GitHub + Cloud Run + GAS)

- **배포 일시**: 2026-12-17
- **프로젝트 폴더**: `AI_deep_class/graph_reporter`

## 1. 최종 GAS 웹앱 접속 URL (클라이언트)
https://script.google.com/macros/s/AKfycbz9sknHsnfCh9DSs_Iju8WtihYaYHlCJS0XjwsYEdD-c_H9lU4Tq3mqvQMjTmnoLc10/exec

- **Deployment ID**: `AKfycbz9sknHsnfCh9DSs_Iju8WtihYaYHlCJS0XjwsYEdD-c_H9lU4Tq3mqvQMjTmnoLc10`
- **Apps Script 편집기**: https://script.google.com/d/1-3C3XdOAQ2clnHM163tvdbSJKkorJutbxV7wqo1ZNGm-izahD3LF_8bA/edit

## 2. Google Cloud Run AI 서버 URL (`main.py` — FastAPI + LangGraph)
https://graph-reporter-895311322856.asia-northeast3.run.app

- **GCP 프로젝트**: `capstone-smartmedi-504910`
- **리전**: `asia-northeast3` (서울)
- **헬스체크**: https://graph-reporter-895311322856.asia-northeast3.run.app/health
- **Gemini LangGraph 활성화(선택)**: Cloud Run 콘솔 → `graph-reporter` → **[새 버전 수정 및 배포] → 변수 및 보안 비밀**에 `GOOGLE_API_KEY` 추가 시 실시간 Gemini Flash 모델로 자동 전환됩니다. (미설정 상태에서도 실시간 뉴스 검색 및 심층 기사 작성이 정상 동작합니다.)

## 3. GitHub 저장소 URL
https://github.com/hwin0204/graph-reporter
