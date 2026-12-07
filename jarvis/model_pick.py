"""Automatic step-up: Jarvis normally runs on the cheap, fast model (Haiku). A request that clearly needs real
reasoning, like planning, comparing, deciding, analysing, debugging or a long pasted text, or one where he says
"think harder", goes to a smarter model (Sonnet) for that one request. Everything else stays cheap.

It's decided with simple rules (free, no extra AI call), and it never happens once today's spend passes 60% of the
daily budget, so the budget still caps it. JARVIS_STEP_UP=off turns it off; JARVIS_STEP_UP_MODEL picks the
smarter model.
"""
import re

from . import config, spend

ASKED = re.compile(r"\b(think (harder|carefully|it through|properly|deeply|about it properly)|use (your|the) "
                   r"(smart|smarter|big|bigger|better|best) (brain|model)|take your time|deep dive|really think)\b", re.I)
HEAVY = re.compile(r"\b(plan|planning|schedule my|strategy|strategi[sz]e|compare|comparison|pros and cons|"
                   r"analy[sz]e|analysis|evaluate|weigh up|decide|decision|help me (choose|pick|decide|figure)|"
                   r"should i|trade-?offs?|debug|troubleshoot|figure out (why|how)|explain (why|how)|step by step|"
                   r"outline|essay|proposal|business plan|review (this|my)|critique|rewrite|budget for|"
                   r"work out|calculate how|break (it|this) down|what would happen if)\b", re.I)
SAFE_SHARE = 0.6        # only step up while today's spend is under 60% of the daily budget
MIN_WORDS = 8           # "should I take an umbrella" is not a hard question
LONG_TEXT = 600         # characters: a pasted email, document or error message


def pick(text):
    """(model, stepped_up) for this request."""
    base = spend.current_model()
    if not config.STEP_UP or "haiku" not in base or config.STEP_UP_MODEL == base:
        return base, False
    if config.DAILY_BUDGET and spend.today() >= SAFE_SHARE * config.DAILY_BUDGET:
        return base, False
    text = text or ""
    asked = bool(ASKED.search(text))
    heavy = bool(HEAVY.search(text)) and len(text.split()) >= MIN_WORDS
    if asked or heavy or len(text) >= LONG_TEXT:
        return config.STEP_UP_MODEL, True
    return base, False
