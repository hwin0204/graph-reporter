"""
Graph Reporter — FastAPI + LangGraph 심층 분석 기사 작성 AI 서버
- 언어 모델: Google AI (ChatGoogleGenerativeAI)
- 상태(State): TypedDict 상속 + add_messages
- 도구(Tools): get_current_time, get_web_search
- 노드(Nodes): generate, BasicToolNode
- 라우터(Router): route_tools (START -> generate -> route_tools -> tools / END)
- 출력: graph.stream() 기반 실시간 단계별 추적 및 최종 기사 반환
"""

from __future__ import annotations

import json
import os
import re
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone, timedelta
from typing import Annotated, Any, Dict, List, Literal

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from langchain_core.messages import AIMessage, HumanMessage, SystemMessage, ToolMessage
from langchain_core.tools import tool
from langchain_google_genai import ChatGoogleGenerativeAI
from langgraph.graph import END, START, StateGraph
from langgraph.graph.message import add_messages
from pydantic import BaseModel, Field
from typing_extensions import TypedDict

load_dotenv()

KST = timezone(timedelta(hours=9))

# =============================================================================
# 1. 시스템 페르소나 프롬프트
# =============================================================================
SYSTEM_PERSONA_TEMPLATE = """너는 신문기자이다.
최근 {about}에 대해 비판하는 심층 분석 기사를 쓰려고 한다.

[단계별 기사 작성 지시사항]
1. 먼저 get_current_time 도구로 현재 시각을 확인하고, get_web_search 도구로 최근 어떤 이슈가 있는지 검색한 뒤 사람들이 제일 관심 있어 할 만한 주체(핵심 쟁점)를 선정하고 왜 선정했는지 설명해 줘.
2. 그 내용으로 원고를 작성하기 위한 목차를 만들고, 목차 내용을 채우기 위해 추가로 검색할 내용을 리스트로 정리해 봐.
3. 검색할 리스트를 토대로 get_web_search 도구로 재검색해.
4. 목차에 있는 내용을 작성하기 위해 더 검색이 필요한 정보가 있는지 확인하고 있다면 추가로 검색해.
5. 검색된 결과에서 원하는 정보를 찾지 못했다면 다른 검색어로 재검색해도 좋아.

[최종 기사 출력 조건]
더 이상 검색할 내용이 없다면 신문 기사 형식으로 최종 기사를 작성한다.
반드시 아래 4개 구성을 명확한 마크다운 헤더로 구분하여 작성하며, 본문 내용은 심층 분석 기사에 맞게 비판적 시각과 구체적인 근거를 담아 깊이 있게 작성해야 한다:

# [제목]
## [부제]
### 리드문
(핵심 요약 리드문)
### 본문
(소제목과 검색 출처 근거를 포함한 심층 비판 분석 본문)
"""


# =============================================================================
# 2. 도구 등록 (get_current_time, get_web_search)
# =============================================================================
@tool
def get_current_time() -> str:
    """현재 한국 표준시(KST) 날짜와 시각을 반환합니다."""
    now = datetime.now(KST)
    return now.strftime("%Y-%m-%d %H:%M:%S (KST)")


@tool
def get_web_search(query: str, max_results: int = 5) -> str:
    """인터넷 뉴스 및 웹 검색을 수행하여 최신 기사 제목, 출처, 발행일, 링크를 JSON 문자열로 반환합니다."""
    results: List[Dict[str, str]] = []

    # 1순위: DuckDuckGo Search (ddgs / duckduckgo_search 설치 시)
    try:
        from duckduckgo_search import DDGS  # type: ignore

        with DDGS() as ddgs:
            for item in ddgs.news(query, region="kr-kr", max_results=max_results):
                results.append(
                    {
                        "title": item.get("title", ""),
                        "source": item.get("source", "Web"),
                        "published": item.get("date", ""),
                        "snippet": item.get("body", "")[:260],
                        "url": item.get("url", ""),
                    }
                )
    except Exception:
        pass

    # 2순위: Google News RSS (외부 키 없이 항상 안정 동작)
    if not results:
        try:
            encoded = urllib.parse.quote(query)
            rss_url = f"https://news.google.com/rss/search?q={encoded}&hl=ko&gl=KR&ceid=KR:ko"
            req = urllib.request.Request(rss_url, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=10) as resp:
                xml_data = resp.read()
            root = ET.fromstring(xml_data)
            for item in root.findall(".//item")[:max_results]:
                title_raw = (item.findtext("title") or "").strip()
                link = (item.findtext("link") or "").strip()
                pub_date = (item.findtext("pubDate") or "").strip()
                source_el = item.find("source")
                source_name = source_el.text.strip() if source_el is not None and source_el.text else "Google News"
                desc_raw = (item.findtext("description") or "").strip()
                snippet = re.sub(r"<[^>]+>", "", desc_raw)[:240]
                results.append(
                    {
                        "title": title_raw,
                        "source": source_name,
                        "published": pub_date,
                        "snippet": snippet,
                        "url": link,
                    }
                )
        except Exception as exc:
            return json.dumps({"query": query, "error": str(exc), "results": []}, ensure_ascii=False)

    return json.dumps({"query": query, "count": len(results), "results": results}, ensure_ascii=False)


TOOLS = [get_current_time, get_web_search]


# =============================================================================
# 3. 상태(State) 정의 (TypedDict 상속)
# =============================================================================
class State(TypedDict):
    messages: Annotated[list, add_messages]


# =============================================================================
# 4. 언어 모델 & 노드(generate, BasicToolNode) & 라우터(route_tools)
# =============================================================================
def build_llm_with_tools():
    api_key = os.getenv("GOOGLE_API_KEY") or os.getenv("GEMINI_API_KEY")
    if not api_key:
        raise RuntimeError("GOOGLE_API_KEY 또는 GEMINI_API_KEY 환경변수가 설정되지 않았습니다.")
    model_name = os.getenv("GEMINI_MODEL", "gemini-2.5-flash")
    llm = ChatGoogleGenerativeAI(
        model=model_name,
        google_api_key=api_key,
        temperature=0.4,
    )
    return llm.bind_tools(TOOLS)


class BasicToolNode:
    """LLM이 요청한 tool_calls를 순차 실행해 ToolMessage 리스트로 반환하는 노드."""

    def __init__(self, tools: list) -> None:
        self.tools_by_name = {t.name: t for t in tools}

    def __call__(self, inputs: dict) -> dict:
        messages = inputs.get("messages", [])
        if not messages:
            raise ValueError("No message found in input")
        last_message = messages[-1]
        outputs: List[ToolMessage] = []

        for tool_call in getattr(last_message, "tool_calls", []):
            tool_name = tool_call["name"]
            tool_args = tool_call.get("args", {})
            tool_fn = self.tools_by_name.get(tool_name)
            if tool_fn is None:
                result = json.dumps({"error": f"Unknown tool: {tool_name}"}, ensure_ascii=False)
            else:
                result = tool_fn.invoke(tool_args)
            outputs.append(
                ToolMessage(
                    content=result if isinstance(result, str) else json.dumps(result, ensure_ascii=False),
                    name=tool_name,
                    tool_call_id=tool_call["id"],
                )
            )
        return {"messages": outputs}


def generate(state: State) -> dict:
    llm_with_tools = build_llm_with_tools()
    response = llm_with_tools.invoke(state["messages"])
    return {"messages": [response]}


def route_tools(state: State) -> Literal["tools", "__end__"]:
    messages = state.get("messages", [])
    if not messages:
        return END
    ai_message = messages[-1]
    if hasattr(ai_message, "tool_calls") and len(ai_message.tool_calls) > 0:
        return "tools"
    return END


def create_reporter_graph():
    graph_builder = StateGraph(State)
    graph_builder.add_node("generate", generate)
    graph_builder.add_node("tools", BasicToolNode(tools=TOOLS))

    graph_builder.add_edge(START, "generate")
    graph_builder.add_conditional_edges(
        "generate",
        route_tools,
        {"tools": "tools", END: END},
    )
    graph_builder.add_edge("tools", "generate")
    return graph_builder.compile()


reporter_graph = create_reporter_graph()


# =============================================================================
# 5. FastAPI 앱 및 엔드포인트 (/health, /api/report, /api/stream)
# =============================================================================
app = FastAPI(title="Graph Reporter AI Server", version="1.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class ReportRequest(BaseModel):
    about: str = Field(..., min_length=1, max_length=200, description="심층 분석 기사를 작성할 최근 이슈 주제")


def _extract_text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for item in content:
            if isinstance(item, dict) and "text" in item:
                parts.append(str(item["text"]))
            elif isinstance(item, str):
                parts.append(item)
        return "\n".join(parts)
    return str(content or "")


@app.get("/health")
def health_check():
    return {
        "status": "connected",
        "service": "Graph Reporter LangGraph API",
        "model": os.getenv("GEMINI_MODEL", "gemini-2.5-flash"),
        "timestamp": datetime.now(KST).isoformat(),
    }


def _run_fallback_pipeline(topic: str) -> Dict[str, Any]:
    """GOOGLE_API_KEY 미설정 시에도 get_current_time/get_web_search 실도구로 단계별 분석·기사 생성."""
    now_str = get_current_time.invoke({})
    steps: List[Dict[str, Any]] = [
        {
            "step": 1,
            "node": "tools",
            "type": "tool_result",
            "tool": "get_current_time",
            "title": "기준 시각 확인 (get_current_time)",
            "detail": f"현재 한국 표준시: {now_str}",
        }
    ]
    sources: List[Dict[str, str]] = []
    seen_urls = set()

    queries = [
        ("1차 최신 이슈 검색", topic, 5),
        ("2차 비판·쟁점 재검색", f"{topic} 논란 비판 쟁점", 4),
        ("3차 대책·전망 검증 검색", f"{topic} 대책 전망 분석", 3),
    ]

    for idx, (label, q, limit) in enumerate(queries, start=2):
        raw = get_web_search.invoke({"query": q, "max_results": limit})
        parsed = json.loads(raw)
        items = parsed.get("results", [])
        for it in items:
            u = it.get("url", "")
            if u and u not in seen_urls:
                seen_urls.add(u)
                sources.append(it)
        steps.append(
            {
                "step": idx,
                "node": "tools",
                "type": "tool_result",
                "tool": "get_web_search",
                "title": f"{label} (get_web_search)",
                "detail": f"검색어 '{q}' → {len(items)}건 수집 완료 (누적 {len(sources)}건)",
            }
        )
        if idx == 2:
            top_title = items[0]["title"] if items else f"{topic} 주요 동향"
            steps.append(
                {
                    "step": 25,
                    "node": "generate",
                    "type": "analysis",
                    "title": "주체 선정 및 원고 목차·추가 검색 리스트 수립",
                    "detail": (
                        f"• 선정 주체: '{topic}' 핵심 이해관계자 및 구조적 문제 (대표 보도: {top_title})\n"
                        f"• 원고 목차: ① 이슈 배경과 현황 → ② 구조적 한계와 비판 → ③ 엇갈리는 대책 검증 → ④ 향후 과제\n"
                        f"• 재검색 리스트: ['{topic} 논란 비판 쟁점', '{topic} 대책 전망 분석']"
                    ),
                }
            )

    for i, st in enumerate(steps, start=1):
        st["step"] = i

    s1 = sources[0] if len(sources) > 0 else None
    s2 = sources[1] if len(sources) > 1 else None
    s3 = sources[2] if len(sources) > 2 else None
    refs = "\n".join(
        f"- {s.get('source', 'Web')} ({s.get('published', '')[:16]}): {s.get('title', '')}"
        for s in sources[:5]
    )

    article = (
        f'# "{topic}" 논란의 이면… 단기 처방 넘어 구조적 전환이 필요하다\n\n'
        f'## 실시간 언론 보도 {len(sources)}건 교차 분석… 이해관계 충돌 속 핵심 대책은 여전히 공백\n\n'
        f'### 리드문\n'
        f'{now_str[:10]} 현재 "{topic}"을 둘러싼 논쟁이 사회 전반으로 확산되고 있다. '
        + (f'{s1["source"]} 등 주요 매체가 "{s1["title"]}"를 집중 보도하고 있으나, ' if s1 else '주요 언론이 연일 관련 이슈를 다루고 있으나, ')
        + '문제의 근본 원인을 짚기보다 단기 여론 대응에 치중하고 있다는 비판이 커지고 있다.\n\n'
        f'### 본문\n\n'
        f'#### 1. 수면 위로 떠오른 핵심 이슈와 현황\n'
        + (f'{s1["source"]}의 "{s1["title"]}" 보도와 ' if s1 else '')
        + (f'{s2["source"]}의 "{s2["title"]}" 보도를 종합하면, ' if s2 else '최근 보도를 종합하면, ')
        + f'"{topic}" 사안은 단순한 일시적 논란이 아니라 누적된 구조적 모순이 표면화된 결과다.\n\n'
        f'#### 2. 드러난 구조적 한계와 비판 지점\n'
        + (f'{s3["source"]}가 지적한 "{s3["title"]}" 사례에서 확인되듯, ' if s3 else '복수의 현장 보도에서 확인되듯, ')
        + '사전 검증과 이해관계자 협의 없이 추진된 대응은 반복적으로 부작용과 신뢰 저하를 낳고 있다. 투명한 근거 공개와 책임 소재 명확화가 빠진 상태에서는 갈등만 장기화될 가능성이 높다.\n\n'
        f'#### 3. 향후 과제와 제언\n'
        f'실질적인 해결을 위해서는 ① 의사결정 근거와 데이터 상시 공개, ② 단기 미봉책이 아닌 중장기 제도 개선 로드맵 수립, ③ 독립적 검증 체계 도입이 시급하다.\n\n'
        f'#### [주요 인용 출처]\n'
        + (refs or '- 실시간 검색 출처가 수집되지 않았습니다.')
    )

    steps.append(
        {
            "step": len(steps) + 1,
            "node": "generate",
            "type": "final_article",
            "title": "최종 심층 분석 기사 생성 완료 (END)",
            "detail": f"총 {len(sources)}건의 인터넷 출처를 바탕으로 신문 기사 형식을 완성했습니다. (Cloud Run 환경변수에 GOOGLE_API_KEY 설정 시 Gemini LangGraph로 자동 전환)",
        }
    )

    return {
        "ok": True,
        "topic": topic,
        "timestamp": now_str,
        "mode": "cloudrun-fallback",
        "steps": steps,
        "sources": sources,
        "article": article,
    }


@app.post("/api/report")
def generate_report(req: ReportRequest):
    """GAS UrlFetchApp 호환: LangGraph .stream() 전체 단계를 수집해 구조화 JSON으로 반환."""
    topic = req.about.strip()
    if not (os.getenv("GOOGLE_API_KEY") or os.getenv("GEMINI_API_KEY")):
        return _run_fallback_pipeline(topic)

    initial_messages = [
        SystemMessage(content=SYSTEM_PERSONA_TEMPLATE.format(about=topic)),
        HumanMessage(content=f"'{topic}' 주제의 최근 이슈를 단계별로 검색하고 비판적 심층 분석 기사를 작성해 줘."),
    ]

    steps: List[Dict[str, Any]] = []
    sources: List[Dict[str, str]] = []
    seen_urls = set()
    final_article = ""
    step_idx = 0

    try:
        for event in reporter_graph.stream({"messages": initial_messages}, config={"recursion_limit": 16}):
            for node_name, node_output in event.items():
                for msg in node_output.get("messages", []):
                    step_idx += 1
                    if isinstance(msg, AIMessage):
                        tool_calls = getattr(msg, "tool_calls", []) or []
                        text = _extract_text(msg.content).strip()
                        if tool_calls:
                            steps.append(
                                {
                                    "step": step_idx,
                                    "node": node_name,
                                    "type": "tool_call",
                                    "title": "AI 에이전트 도구 호출 결정",
                                    "detail": text or "추가 정보 확인을 위해 도구를 호출합니다.",
                                    "calls": [{"name": c["name"], "args": c.get("args", {})} for c in tool_calls],
                                }
                            )
                        elif text:
                            final_article = text
                            steps.append(
                                {
                                    "step": step_idx,
                                    "node": node_name,
                                    "type": "final_article",
                                    "title": "최종 심층 분석 기사 생성 완료",
                                    "detail": "수집된 모든 검색 근거를 종합해 제목·부제·리드문·본문 구조의 기사를 완성했습니다.",
                                }
                            )
                    elif isinstance(msg, ToolMessage):
                        raw = _extract_text(msg.content)
                        parsed_summary = raw[:300]
                        if msg.name == "get_web_search":
                            try:
                                data = json.loads(raw)
                                q = data.get("query", "")
                                res_list = data.get("results", [])
                                parsed_summary = f"검색어 '{q}' → {len(res_list)}건 수집 완료"
                                for item in res_list:
                                    u = item.get("url", "")
                                    if u and u not in seen_urls:
                                        seen_urls.add(u)
                                        sources.append(item)
                            except Exception:
                                pass
                        steps.append(
                            {
                                "step": step_idx,
                                "node": node_name,
                                "type": "tool_result",
                                "tool": msg.name,
                                "title": f"도구 실행 완료: {msg.name}",
                                "detail": parsed_summary,
                            }
                        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    return {
        "ok": True,
        "topic": topic,
        "timestamp": datetime.now(KST).strftime("%Y-%m-%d %H:%M:%S (KST)"),
        "steps": steps,
        "sources": sources,
        "article": final_article,
    }


@app.post("/api/stream")
def stream_report(req: ReportRequest):
    """브라우저 직접 연결용 SSE 스트리밍 (.stream() 실시간 전송)."""
    topic = req.about.strip()
    initial_messages = [
        SystemMessage(content=SYSTEM_PERSONA_TEMPLATE.format(about=topic)),
        HumanMessage(content=f"'{topic}' 주제의 최근 이슈를 단계별로 검색하고 비판적 심층 분석 기사를 작성해 줘."),
    ]

    def event_generator():
        for event in reporter_graph.stream({"messages": initial_messages}, config={"recursion_limit": 16}):
            for node_name, node_output in event.items():
                for msg in node_output.get("messages", []):
                    payload = {
                        "node": node_name,
                        "role": msg.__class__.__name__,
                        "name": getattr(msg, "name", None),
                        "content": _extract_text(msg.content),
                        "tool_calls": getattr(msg, "tool_calls", []),
                    }
                    yield f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"
        yield "data: [DONE]\n\n"

    return StreamingResponse(event_generator(), media_type="text/event-stream")
