# Graph Reporter AI

인터넷 검색 후 최근 이슈를 비판적으로 심층 분석해 신문 기사(제목·부제·리드문·본문)를 자동 작성하고, 단계별 생성 과정을 시각화하는 **FastAPI + LangGraph + Google Apps Script(GAS)** 대시보드 웹 앱입니다.

## 아키텍처
- **AI 백엔드 (`main.py`)**: FastAPI + LangGraph (`State(TypedDict)`, `ChatGoogleGenerativeAI`, `get_current_time`, `get_web_search`, `generate`, `BasicToolNode`, `route_tools`, `.stream()`)
- **클라이언트 (`gas/`)**: Google Apps Script (`Code.gs`, `Index.html`, `appsscript.json`) — 상단 `🟢 Connected` 서버 상태 표시, 좌/우 2단 분할 대시보드(블루 검색 분석 / 에메랄드 기사 전문), 하단 인터넷 소스 출처 메타데이터 카드

## Google Cloud Run 환경변수 설정
- `GOOGLE_API_KEY` (또는 `GEMINI_API_KEY`): Google AI Studio에서 발급한 Gemini API 키
- `GEMINI_MODEL`: `gemini-2.5-flash` (기본값)
