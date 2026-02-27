import React, { useState, useEffect, useCallback, useRef, memo } from 'react';
import {
  ComposedChart, Area, Line, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, ReferenceLine, Legend, BarChart, Bar
} from 'recharts';
import {
  initFirebase, signInWithGoogle, signOutUser, subscribeToAuth,
  createFirestoreStorage, createLocalStorage, migrateLocalStorageToFirestore,
  getFirebaseDb
} from './firebase.js';

// ─── Storage (synchronous init, replaced by Firebase when configured) ────────
if (typeof window !== 'undefined' && !window.storage) {
  window.storage = createLocalStorage();
}

// ─── Gemini helpers ───────────────────────────────────────────────────────────
const getApiKey = () => typeof window !== 'undefined' ? (localStorage.getItem("gemini_api_key") || "") : "";
const getModel  = () => typeof window !== 'undefined' ? (localStorage.getItem("gemini_model")  || "gemini-2.0-flash") : "gemini-2.0-flash";

const callGemini = async (prompt) => {
  const apiKey = getApiKey();
  if (!apiKey) return "⚠️ Erro: Chave da API do Gemini não configurada. Clique no ícone ⚙️ no topo.";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${getModel()}:generateContent?key=${apiKey}`;
  const payload = { contents: [{ parts: [{ text: prompt }] }] };
  let retries = 3;
  let delay = 1000;
  while (retries > 0) {
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      if (!response.ok) throw new Error(`API Error: ${response.status}`);
      const result = await response.json();
      return result.candidates?.[0]?.content?.parts?.[0]?.text || "Não foi possível gerar a resposta.";
    } catch (error) {
      retries--;
      if (retries === 0) return "Erro ao conectar com a IA. Verifique a sua API Key ou tente novamente.";
      await new Promise(r => setTimeout(r, delay));
      delay *= 2;
    }
  }
};

const callGeminiJSON = async (prompt, schema) => {
  const apiKey = getApiKey();
  if (!apiKey) return null;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${getModel()}:generateContent?key=${apiKey}`;
  const payload = {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: { responseMimeType: "application/json", responseSchema: schema }
  };
  try {
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    if (!response.ok) return null;
    const result = await response.json();
    const text = result.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) return null;
    return JSON.parse(text);
  } catch (e) { return null; }
};

// ─── Constants ────────────────────────────────────────────────────────────────
const COLORS = {
  primary:   "#6366f1",
  secondary: "#8b5cf6",
  accent:    "#06b6d4",
  success:   "#10b981",
  warning:   "#f59e0b",
  danger:    "#ef4444",
  bg:        "#09090f",
  surface:   "#0f0f1a",
  card:      "#13131f",
  border:    "#1e1e2e",
  text:      "#e2e8f0",
  muted:     "#64748b",
};

const WORKOUT_TYPES = [
  { value: "none",     label: "Sem treino"        },
  { value: "light",    label: "Leve (cardio leve)" },
  { value: "moderate", label: "Moderado"           },
  { value: "heavy",    label: "Pesado (força)"     },
  { value: "extreme",  label: "Extremo (competição)"},
];

const DEFAULT_TOL = {
  half_life_h: 4,
  peak_effect: 1.0,
  current_tolerance: 1.0,
  baseline_tolerance: 1.0,
  recovery_rate: 0.05,
  dose_response_slope: 1.0,
};

const DEFAULT_RECOVERY = {
  sleep_h: 8,
  stress: 0.5,
  nutrition: 0.8,
  hydration: 0.8,
};

// ─── PK/PD computation ────────────────────────────────────────────────────────
function computeToleranceFromParams(params, recovery) {
  const { current_tolerance, baseline_tolerance, recovery_rate } = params;
  const { sleep_h, stress, nutrition, hydration } = recovery;

  const sleepScore     = Math.min(sleep_h / 8, 1.2);
  const recoveryFactor = sleepScore * (1 - stress * 0.3) * nutrition * hydration;
  const recoveryAmount = recovery_rate * recoveryFactor;
  const newTol = Math.max(baseline_tolerance, current_tolerance - recoveryAmount);
  return parseFloat(newTol.toFixed(4));
}

function computePKPD(doses, params) {
  if (!doses || doses.length === 0) return [];

  const { half_life_h, peak_effect, current_tolerance, dose_response_slope } = params;
  const lambda = Math.log(2) / half_life_h;

  const timePoints = [];
  for (let h = 0; h <= 24; h += 0.25) timePoints.push(h);

  return timePoints.map(t => {
    let concentration = 0;
    for (const d of doses) {
      const dt = t - d.time_h;
      if (dt >= 0) {
        concentration += d.amount * Math.exp(-lambda * dt);
      }
    }
    const effect = peak_effect * (1 - Math.exp(-dose_response_slope * concentration)) / current_tolerance;
    return {
      time:          parseFloat(t.toFixed(2)),
      concentration: parseFloat(concentration.toFixed(4)),
      effect:        parseFloat(Math.min(effect, 1).toFixed(4)),
    };
  });
}

// ─── Styles ───────────────────────────────────────────────────────────────────
const ST = {
  app: {
    minHeight: "100vh", width: "100%", boxSizing: "border-box",
    background: COLORS.bg, color: COLORS.text,
    fontFamily: "'Inter',system-ui,sans-serif", padding: "14px"
  },
  card: {
    background: COLORS.card, border: `1px solid ${COLORS.border}`,
    borderRadius: 12, padding: "16px", marginBottom: 12
  },
  grid: {
    display: "grid",
    gridTemplateColumns: "320px 1fr",
    gap: 14,
    alignItems: "start"
  },
  btn: (bg = COLORS.primary) => ({
    background: bg, color: "#fff", border: "none",
    borderRadius: 8, padding: "8px 16px", cursor: "pointer",
    fontSize: 13, fontWeight: 600, transition: "opacity .15s"
  }),
  btnD: {
    background: COLORS.danger, color: "#fff", border: "none",
    borderRadius: 8, padding: "6px 12px", cursor: "pointer",
    fontSize: 12, fontWeight: 600
  },
  input: {
    width: "100%", background: "#1a1a2e", border: `1px solid ${COLORS.border}`,
    borderRadius: 8, padding: "8px 10px", color: COLORS.text, fontSize: 13,
    outline: "none", boxSizing: "border-box"
  },
  select: {
    width: "100%", background: "#1a1a2e", border: `1px solid ${COLORS.border}`,
    borderRadius: 8, padding: "8px 10px", color: COLORS.text, fontSize: 13,
    outline: "none", boxSizing: "border-box"
  },
  label: { fontSize: 11, color: COLORS.muted, marginBottom: 4, display: "block" },
  tab: (active) => ({
    padding: "8px 18px", border: "none", borderRadius: 8,
    background: active ? COLORS.primary : "transparent",
    color: active ? "#fff" : COLORS.muted,
    cursor: "pointer", fontSize: 13, fontWeight: 600, transition: "all .15s"
  }),
  badge: (color) => ({
    display: "inline-block", padding: "2px 8px", borderRadius: 20,
    background: color + "22", color: color, fontSize: 11, fontWeight: 600
  }),
  sectionTitle: {
    fontSize: 12, fontWeight: 700, color: COLORS.muted,
    textTransform: "uppercase", letterSpacing: 1, marginBottom: 10
  },
};

// ─── Calendar ─────────────────────────────────────────────────────────────────
const Calendar = memo(function Calendar({ selectedDate, onSelectDate, loggedDays }) {
  const today    = new Date();
  const [viewYear, setViewYear]   = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth());

  const firstDay  = new Date(viewYear, viewMonth, 1).getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const cells = [];
  for (let i = 0; i < firstDay; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);

  const fmt = (d) => {
    const mm = String(viewMonth + 1).padStart(2, "0");
    const dd = String(d).padStart(2, "0");
    return `${viewYear}-${mm}-${dd}`;
  };

  const prevMonth = () => {
    if (viewMonth === 0) { setViewYear(y => y - 1); setViewMonth(11); }
    else setViewMonth(m => m - 1);
  };
  const nextMonth = () => {
    if (viewMonth === 11) { setViewYear(y => y + 1); setViewMonth(0); }
    else setViewMonth(m => m + 1);
  };

  const monthNames = ["Janeiro","Fevereiro","Março","Abril","Maio","Junho",
                      "Julho","Agosto","Setembro","Outubro","Novembro","Dezembro"];
  const dayNames   = ["Dom","Seg","Ter","Qua","Qui","Sex","Sáb"];

  const todayStr = `${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,"0")}-${String(today.getDate()).padStart(2,"0")}`;

  return (
    <div style={ST.card}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
        <button onClick={prevMonth} style={{...ST.btn(COLORS.border),padding:"4px 10px",fontSize:14}}>‹</button>
        <span style={{fontWeight:700,fontSize:13}}>{monthNames[viewMonth]} {viewYear}</span>
        <button onClick={nextMonth} style={{...ST.btn(COLORS.border),padding:"4px 10px",fontSize:14}}>›</button>
      </div>
      <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",gap:2,marginBottom:4}}>
        {dayNames.map(d => (
          <div key={d} style={{textAlign:"center",fontSize:10,color:COLORS.muted,fontWeight:600,padding:"2px 0"}}>{d}</div>
        ))}
      </div>
      <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",gap:2}}>
        {cells.map((d, i) => {
          if (!d) return <div key={`e${i}`} />;
          const key   = fmt(d);
          const isSel = key === selectedDate;
          const isLog = loggedDays.has(key);
          const isTod = key === todayStr;
          return (
            <button key={key} onClick={() => onSelectDate(key)}
              style={{
                padding:"5px 0", border:"none", borderRadius:6, cursor:"pointer",
                fontSize:12, fontWeight: isSel||isTod ? 700 : 400,
                background: isSel ? COLORS.primary : isLog ? COLORS.primary+"33" : "transparent",
                color: isSel ? "#fff" : isTod ? COLORS.accent : isLog ? COLORS.primary : COLORS.text,
                outline: isTod && !isSel ? `1px solid ${COLORS.accent}` : "none",
              }}>
              {d}
            </button>
          );
        })}
      </div>
    </div>
  );
});

// ─── LeftPanel ────────────────────────────────────────────────────────────────
const LeftPanel = memo(function LeftPanel({
  selectedDate, dayData, onDayDataChange,
  onSave, onAiInsight, onAutoFill,
  isSaving, isInsightLoading, isAutoFilling,
}) {
  const {
    substance = "", dose_mg = "", time_h = 12, route = "oral",
    notes = "", mood_before = 5, mood_after = 5,
    sleep_h = 8, stress = 0.5, nutrition = 0.8, hydration = 0.8,
    workout = "none", extra_doses = [],
  } = dayData;

  const set = (field, val) => onDayDataChange({ ...dayData, [field]: val });

  const addExtraDose = () => {
    const newDoses = [...extra_doses, { substance: substance, amount: parseFloat(dose_mg) || 100, time_h: 14 }];
    set("extra_doses", newDoses);
  };
  const removeExtraDose = (idx) => {
    const newDoses = extra_doses.filter((_, i) => i !== idx);
    set("extra_doses", newDoses);
  };
  const updateExtraDose = (idx, field, val) => {
    const newDoses = extra_doses.map((d, i) => i === idx ? { ...d, [field]: val } : d);
    set("extra_doses", newDoses);
  };

  return (
    <div>
      {/* NLP Auto-fill */}
      <div style={ST.card}>
        <div style={ST.sectionTitle}>Preenchimento Rápido IA</div>
        <button
          onClick={onAutoFill}
          disabled={isAutoFilling}
          style={{...ST.btn(COLORS.secondary), width:"100%", marginBottom:6}}
        >
          {isAutoFilling ? "A analisar..." : "✨ Preencher com IA (texto livre)"}
        </button>
        <div style={{fontSize:10,color:COLORS.muted,textAlign:"center"}}>
          A IA irá perguntar o que tomou e preencher automaticamente
        </div>
      </div>

      {/* Substance */}
      <div style={ST.card}>
        <div style={ST.sectionTitle}>Substância Principal</div>
        <label style={ST.label}>Substância</label>
        <input style={{...ST.input, marginBottom:8}} value={substance}
          onChange={e => set("substance", e.target.value)} placeholder="ex: Cafeína, Ritalina…" />

        <label style={ST.label}>Dose (mg)</label>
        <input style={{...ST.input, marginBottom:8}} type="number" value={dose_mg}
          onChange={e => set("dose_mg", e.target.value)} placeholder="ex: 200" />

        <label style={ST.label}>Hora de toma (0–24h)</label>
        <input style={{...ST.input, marginBottom:8}} type="number" min={0} max={24} step={0.5}
          value={time_h} onChange={e => set("time_h", parseFloat(e.target.value))} />

        <label style={ST.label}>Via de administração</label>
        <select style={{...ST.select, marginBottom:8}} value={route}
          onChange={e => set("route", e.target.value)}>
          <option value="oral">Oral</option>
          <option value="sublingual">Sublingual</option>
          <option value="intranasal">Intranasal</option>
          <option value="intravenous">Intravenoso</option>
          <option value="inhalation">Inalação</option>
          <option value="transdermal">Transdérmico</option>
        </select>
      </div>

      {/* Extra doses */}
      <div style={ST.card}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8}}>
          <div style={ST.sectionTitle}>Doses Adicionais</div>
          <button onClick={addExtraDose} style={{...ST.btn(COLORS.success),padding:"3px 10px",fontSize:11}}>+ Dose</button>
        </div>
        {extra_doses.length === 0 && (
          <div style={{fontSize:11,color:COLORS.muted,textAlign:"center",padding:"8px 0"}}>Nenhuma dose adicional</div>
        )}
        {extra_doses.map((d, i) => (
          <div key={i} style={{background:"#1a1a2e",borderRadius:8,padding:8,marginBottom:6}}>
            <div style={{display:"flex",gap:6,marginBottom:4}}>
              <input style={{...ST.input,flex:2}} value={d.substance} placeholder="Substância"
                onChange={e => updateExtraDose(i,"substance",e.target.value)} />
              <input style={{...ST.input,flex:1}} type="number" value={d.amount} placeholder="mg"
                onChange={e => updateExtraDose(i,"amount",parseFloat(e.target.value))} />
              <input style={{...ST.input,flex:1}} type="number" value={d.time_h} placeholder="h"
                min={0} max={24} step={0.5}
                onChange={e => updateExtraDose(i,"time_h",parseFloat(e.target.value))} />
            </div>
            <button onClick={() => removeExtraDose(i)} style={{...ST.btnD,width:"100%",padding:"3px 0",fontSize:11}}>
              Remover
            </button>
          </div>
        ))}
      </div>

      {/* Recovery */}
      <div style={ST.card}>
        <div style={ST.sectionTitle}>Recuperação</div>
        <label style={ST.label}>Sono (horas): {sleep_h}h</label>
        <input style={{...ST.input,marginBottom:8}} type="range" min={0} max={12} step={0.5}
          value={sleep_h} onChange={e => set("sleep_h", parseFloat(e.target.value))} />

        <label style={ST.label}>Stress: {Math.round(stress*100)}%</label>
        <input style={{...ST.input,marginBottom:8}} type="range" min={0} max={1} step={0.05}
          value={stress} onChange={e => set("stress", parseFloat(e.target.value))} />

        <label style={ST.label}>Nutrição: {Math.round(nutrition*100)}%</label>
        <input style={{...ST.input,marginBottom:8}} type="range" min={0} max={1} step={0.05}
          value={nutrition} onChange={e => set("nutrition", parseFloat(e.target.value))} />

        <label style={ST.label}>Hidratação: {Math.round(hydration*100)}%</label>
        <input style={{...ST.input,marginBottom:8}} type="range" min={0} max={1} step={0.05}
          value={hydration} onChange={e => set("hydration", parseFloat(e.target.value))} />

        <label style={ST.label}>Treino</label>
        <select style={ST.select} value={workout} onChange={e => set("workout", e.target.value)}>
          {WORKOUT_TYPES.map(w => <option key={w.value} value={w.value}>{w.label}</option>)}
        </select>
      </div>

      {/* Mood */}
      <div style={ST.card}>
        <div style={ST.sectionTitle}>Humor</div>
        <label style={ST.label}>Humor antes: {mood_before}/10</label>
        <input style={{...ST.input,marginBottom:8}} type="range" min={1} max={10}
          value={mood_before} onChange={e => set("mood_before", parseInt(e.target.value))} />

        <label style={ST.label}>Humor depois: {mood_after}/10</label>
        <input style={{...ST.input,marginBottom:8}} type="range" min={1} max={10}
          value={mood_after} onChange={e => set("mood_after", parseInt(e.target.value))} />
      </div>

      {/* Notes */}
      <div style={ST.card}>
        <div style={ST.sectionTitle}>Notas</div>
        <textarea style={{...ST.input, height:80, resize:"vertical"}} value={notes}
          onChange={e => set("notes", e.target.value)} placeholder="Observações, efeitos, contexto…" />
      </div>

      {/* Actions */}
      <div style={{display:"flex",gap:8,marginBottom:12}}>
        <button onClick={onSave} disabled={isSaving}
          style={{...ST.btn(COLORS.success),flex:1}}>
          {isSaving ? "A guardar…" : "💾 Guardar"}
        </button>
        <button onClick={onAiInsight} disabled={isInsightLoading}
          style={{...ST.btn(COLORS.primary),flex:1}}>
          {isInsightLoading ? "A analisar…" : "🧠 Insight IA"}
        </button>
      </div>
    </div>
  );
});

// ─── App ──────────────────────────────────────────────────────────────────────
export default function App() {
  const todayStr = (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
  })();

  // Core state
  const [tab,            setTab]            = useState("log");
  const [selectedDate,   setSelectedDate]   = useState(todayStr);
  const [dayData,        setDayData]        = useState({});
  const [loggedDays,     setLoggedDays]     = useState(new Set());
  const [isSaving,       setIsSaving]       = useState(false);
  const [aiInsight,      setAiInsight]      = useState("");
  const [isInsightLoading, setIsInsightLoading] = useState(false);
  const [isAutoFilling,  setIsAutoFilling]  = useState(false);
  const [showSettings,   setShowSettings]   = useState(false);
  const [apiInput,       setApiInput]       = useState(() => localStorage.getItem("gemini_api_key") || "");
  const [history,        setHistory]        = useState([]);

  // Multi-sim state
  const [multiSubs,      setMultiSubs]      = useState([
    { substance: "Cafeína", dose_mg: 200, time_h: 8,  half_life_h: 5,  color: COLORS.primary  },
    { substance: "L-Teanina", dose_mg: 100, time_h: 8, half_life_h: 3, color: COLORS.secondary },
  ]);
  const [multiChartData, setMultiChartData] = useState([]);

  // Sim optimizer state
  const [simParams,      setSimParams]      = useState({ ...DEFAULT_TOL });
  const [simRecovery,    setSimRecovery]    = useState({ ...DEFAULT_RECOVERY });
  const [simChartData,   setSimChartData]   = useState([]);
  const [simAiResult,    setSimAiResult]    = useState("");
  const [isSimAiLoading, setIsSimAiLoading] = useState(false);

  // Firebase state
  const [fbUser,           setFbUser]           = useState(null);
  const [fbConfigInput,    setFbConfigInput]    = useState(() => localStorage.getItem("firebase_config") || "");
  const [fbConfigApplied,  setFbConfigApplied]  = useState(false);
  const [modelInput,       setModelInput]       = useState(() => localStorage.getItem("gemini_model") || "gemini-2.0-flash");

  // TTS state (Web Speech API)
  const [isTtsPlaying,  setIsTtsPlaying]  = useState(false);
  const [cachedPtVoice, setCachedPtVoice] = useState(null);

  // Ref for loggedDays in loadDay callback
  const loggedDaysRef = useRef(new Set());
  useEffect(() => { loggedDaysRef.current = loggedDays; }, [loggedDays]);

  // ── Load pt-BR voice (WebKit/iOS loads voices async) ───────────────────────
  useEffect(() => {
    const loadVoices = () => {
      const voices = window.speechSynthesis?.getVoices() || [];
      const ptVoice = voices.find(v => v.lang === 'pt-BR' || v.lang === 'pt_BR' || v.lang.startsWith('pt'));
      if (ptVoice) setCachedPtVoice(ptVoice);
    };
    loadVoices();
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.onvoiceschanged = loadVoices;
    }
    return () => {
      if (typeof window !== 'undefined' && window.speechSynthesis) {
        window.speechSynthesis.onvoiceschanged = null;
      }
    };
  }, []);

  // ── Reset TTS when insight changes ─────────────────────────────────────────
  useEffect(() => {
    setIsTtsPlaying(false);
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
  }, [aiInsight]);

  // ── Initialize Firebase from stored config on mount ────────────────────────
  useEffect(() => {
    const storedConfig = localStorage.getItem("firebase_config");
    if (storedConfig) {
      try {
        const config = JSON.parse(storedConfig);
        const result = initFirebase(config);
        if (result) setFbConfigApplied(true);
      } catch(e) { /* invalid config, ignore */ }
    }
  }, []);

  // ── refreshIndex: reload the set of logged days ────────────────────────────
  const refreshIndex = useCallback(async () => {
    try {
      const { keys } = await window.storage.list("ldx_day:");
      setLoggedDays(new Set(keys.map(k => k.replace("ldx_day:", ""))));
    } catch (e) {
      console.error("refreshIndex error:", e);
    }
  }, []);

  // ── Auth state listener ────────────────────────────────────────────────────
  useEffect(() => {
    const unsub = subscribeToAuth(async (user) => {
      setFbUser(user);
      if (user) {
        const db = getFirebaseDb();
        if (db) {
          await migrateLocalStorageToFirestore(db, user.uid);
          window.storage = createFirestoreStorage(db, user.uid);
          refreshIndex();
        }
      } else {
        window.storage = createLocalStorage();
        refreshIndex();
      }
    });
    return unsub;
  }, [refreshIndex]);

  // ── Load day data ──────────────────────────────────────────────────────────
  const loadDay = useCallback(async (key) => {
    try {
      const item = await window.storage.get(`ldx_day:${key}`);
      if (item) {
        setDayData(JSON.parse(item.value));
      } else {
        // Only update if not already in logged days (avoid resetting unsaved changes)
        if (!loggedDaysRef.current.has(key)) {
          setDayData({});
        }
      }
    } catch (e) {
      console.error("loadDay error:", e);
      setDayData({});
    }
  }, []);

  useEffect(() => { loadDay(selectedDate); }, [selectedDate, loadDay]);

  // ── Load index on mount ────────────────────────────────────────────────────
  useEffect(() => { refreshIndex(); }, [refreshIndex]);

  // ── Load history for history tab ───────────────────────────────────────────
  useEffect(() => {
    if (tab !== "history") return;
    (async () => {
      try {
        const { keys } = await window.storage.list("ldx_day:");
        const entries = [];
        for (const k of keys.sort().reverse().slice(0, 60)) {
          const item = await window.storage.get(k);
          if (item) {
            const date = k.replace("ldx_day:", "");
            entries.push({ date, ...JSON.parse(item.value) });
          }
        }
        setHistory(entries);
      } catch (e) {
        console.error("loadHistory error:", e);
      }
    })();
  }, [tab]);

  // ── Multi-substance chart ──────────────────────────────────────────────────
  useEffect(() => {
    if (tab !== "multi") return;
    const timePoints = [];
    for (let h = 0; h <= 24; h += 0.25) timePoints.push(h);

    const data = timePoints.map(t => {
      const row = { time: parseFloat(t.toFixed(2)) };
      let total = 0;
      for (const s of multiSubs) {
        const lambda = Math.log(2) / s.half_life_h;
        const dt = t - s.time_h;
        const conc = dt >= 0 ? s.dose_mg * Math.exp(-lambda * dt) : 0;
        row[s.substance] = parseFloat(conc.toFixed(2));
        total += conc;
      }
      row["Total"] = parseFloat(total.toFixed(2));
      return row;
    });
    setMultiChartData(data);
  }, [tab, multiSubs]);

  // ── Sim chart ──────────────────────────────────────────────────────────────
  useEffect(() => {
    if (tab !== "sim") return;
    const doses = [{ amount: 100, time_h: simRecovery.sleep_h || 8 }];
    const data = computePKPD(doses, simParams);
    setSimChartData(data);
  }, [tab, simParams, simRecovery]);

  // ── Save day ───────────────────────────────────────────────────────────────
  const handleSave = async () => {
    setIsSaving(true);
    try {
      await window.storage.set(`ldx_day:${selectedDate}`, JSON.stringify(dayData));
      await refreshIndex();
    } catch (e) {
      console.error("handleSave error:", e);
      alert("Erro ao guardar. Tente novamente.");
    }
    setIsSaving(false);
  };

  // ── AI insight ─────────────────────────────────────────────────────────────
  const handleAiInsight = async () => {
    setIsInsightLoading(true);
    setAiInsight("");
    const prompt = `És um assistente farmacológico especializado. Analisa estes dados de um utilizador e dá um insight conciso (máx. 200 palavras) em português de Portugal:
Data: ${selectedDate}
Substância: ${dayData.substance || "não registada"}
Dose: ${dayData.dose_mg || "?"}mg via ${dayData.route || "oral"}
Hora: ${dayData.time_h || "?"}h
Sono: ${dayData.sleep_h || "?"}h | Stress: ${Math.round((dayData.stress||0.5)*100)}% | Nutrição: ${Math.round((dayData.nutrition||0.8)*100)}% | Hidratação: ${Math.round((dayData.hydration||0.8)*100)}%
Humor antes: ${dayData.mood_before || "?"}/10 | Humor depois: ${dayData.mood_after || "?"}/10
Treino: ${dayData.workout || "none"}
Notas: ${dayData.notes || "nenhuma"}
Doses adicionais: ${JSON.stringify(dayData.extra_doses || [])}

Dá um insight prático sobre interações, timing, recuperação e otimização do protocolo.`;
    const insight = await callGemini(prompt);
    setAiInsight(insight);
    setIsInsightLoading(false);
  };

  // ── NLP auto-fill ──────────────────────────────────────────────────────────
  const handleAutoFill = async () => {
    const userText = window.prompt("Descreva o que tomou hoje (ex: 'tomei 200mg de cafeína às 8h e 100mg de L-teanina'):");
    if (!userText) return;
    setIsAutoFilling(true);
    const schema = {
      type: "object",
      properties: {
        substance:    { type: "string"  },
        dose_mg:      { type: "number"  },
        time_h:       { type: "number"  },
        route:        { type: "string"  },
        notes:        { type: "string"  },
        mood_before:  { type: "number"  },
        mood_after:   { type: "number"  },
        sleep_h:      { type: "number"  },
        stress:       { type: "number"  },
        nutrition:    { type: "number"  },
        hydration:    { type: "number"  },
        workout:      { type: "string"  },
        extra_doses: {
          type: "array",
          items: {
            type: "object",
            properties: {
              substance: { type: "string" },
              amount:    { type: "number" },
              time_h:    { type: "number" },
            }
          }
        }
      }
    };
    const prompt = `Extrai informação farmacológica deste texto em português e retorna JSON estruturado.
Texto: "${userText}"
Regras:
- route deve ser: oral, sublingual, intranasal, intravenous, inhalation ou transdermal
- workout deve ser: none, light, moderate, heavy ou extreme
- stress/nutrition/hydration são valores entre 0 e 1
- mood_before/mood_after são valores entre 1 e 10
- time_h é em horas (0-24)
- Se houver múltiplas substâncias, a principal vai no campo substance/dose_mg/time_h, as restantes em extra_doses
- Preenche apenas o que conseguires inferir do texto`;
    const result = await callGeminiJSON(prompt, schema);
    if (result) {
      setDayData(prev => ({ ...prev, ...result }));
    } else {
      alert("Não foi possível extrair informação. Tente descrever de forma mais clara.");
    }
    setIsAutoFilling(false);
  };

  // ── Sim AI optimize ────────────────────────────────────────────────────────
  const handleSimAiOptimize = async () => {
    setIsSimAiLoading(true);
    setSimAiResult("");
    const schema = {
      type: "object",
      properties: {
        half_life_h:          { type: "number" },
        peak_effect:          { type: "number" },
        current_tolerance:    { type: "number" },
        baseline_tolerance:   { type: "number" },
        recovery_rate:        { type: "number" },
        dose_response_slope:  { type: "number" },
        recommendation:       { type: "string" },
      }
    };
    const prompt = `És um especialista em farmacocinética. Com base nestes parâmetros atuais, sugere valores otimizados para minimizar tolerância e maximizar efeito terapêutico:
Meia-vida: ${simParams.half_life_h}h
Efeito pico: ${simParams.peak_effect}
Tolerância atual: ${simParams.current_tolerance}
Tolerância basal: ${simParams.baseline_tolerance}
Taxa recuperação: ${simParams.recovery_rate}
Slope dose-resposta: ${simParams.dose_response_slope}
Sono: ${simRecovery.sleep_h}h | Stress: ${simRecovery.stress} | Nutrição: ${simRecovery.nutrition} | Hidratação: ${simRecovery.hydration}

Retorna JSON com parâmetros otimizados e uma recomendação em português (máx 150 palavras).`;
    const result = await callGeminiJSON(prompt, schema);
    if (result) {
      const { recommendation, ...params } = result;
      setSimParams(prev => ({ ...prev, ...params }));
      setSimAiResult(recommendation || "Parâmetros otimizados aplicados.");
    } else {
      setSimAiResult("Não foi possível otimizar. Verifique a sua API Key.");
    }
    setIsSimAiLoading(false);
  };

  // ── TTS (Web Speech API) ───────────────────────────────────────────────────
  const playInsightAudio = () => {
    if (!('speechSynthesis' in window)) {
      alert("Síntese de voz não suportada neste dispositivo.");
      return;
    }
    if (isTtsPlaying) {
      window.speechSynthesis.cancel();
      setIsTtsPlaying(false);
      return;
    }
    const utterance = new SpeechSynthesisUtterance(aiInsight);
    utterance.lang = 'pt-BR';
    if (cachedPtVoice) utterance.voice = cachedPtVoice;
    utterance.rate = 1.0;
    utterance.pitch = 1.0;
    utterance.onend  = () => setIsTtsPlaying(false);
    utterance.onerror = () => setIsTtsPlaying(false);
    window.speechSynthesis.speak(utterance);
    setIsTtsPlaying(true);
  };

  // ── Firebase config handlers ───────────────────────────────────────────────
  const handleApplyFbConfig = () => {
    try {
      const config = JSON.parse(fbConfigInput);
      const result = initFirebase(config);
      if (result) {
        localStorage.setItem("firebase_config", fbConfigInput);
        setFbConfigApplied(true);
        alert("Configuração Firebase aplicada! Clique em 'Entrar com Google' para sincronizar.");
      } else {
        alert("Configuração inválida. Verifique o JSON do Firebase.");
      }
    } catch(e) {
      alert("JSON inválido. Cole o objeto de configuração do Firebase Console.");
    }
  };

  const handleGoogleLogin = async () => {
    const user = await signInWithGoogle();
    if (!user) alert("Login cancelado ou erro. Tente novamente.");
  };

  const handleGoogleLogout = async () => {
    await signOutUser();
    window.storage = createLocalStorage();
  };

  // ── Backup / Restore ───────────────────────────────────────────────────────
  const handleBackup = async () => {
    try {
      const { keys } = await window.storage.list("ldx_day:");
      const data = {};
      for (const k of keys) {
        const item = await window.storage.get(k);
        if (item) data[k] = item.value;
      }
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement("a");
      a.href = url;
      a.download = `pharmcalc-backup-${todayStr}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      alert("Erro ao exportar: " + e.message);
    }
  };

  const handleRestore = () => {
    const input = document.createElement("input");
    input.type  = "file";
    input.accept = ".json";
    input.onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        const text = await file.text();
        const data = JSON.parse(text);
        for (const [k, v] of Object.entries(data)) {
          await window.storage.set(k, v);
        }
        await refreshIndex();
        alert(`Restauro concluído: ${Object.keys(data).length} entradas importadas.`);
      } catch (err) {
        alert("Erro ao restaurar: " + err.message);
      }
    };
    input.click();
  };

  // ─────────────────────────────────────────────────────────────────────────
  // RENDER
  // ─────────────────────────────────────────────────────────────────────────
  return (
    <div style={ST.app}>

      {/* ── Header ── */}
      <div style={{
        display:"flex", justifyContent:"space-between", alignItems:"flex-start",
        marginBottom:16, paddingBottom:12, borderBottom:`1px solid ${COLORS.border}`
      }}>
        <div>
          <h1 style={{margin:0, fontSize:20, fontWeight:800, letterSpacing:-0.5}}>
            💊 PharmCalc
          </h1>
          <div style={{fontSize:11, color:COLORS.muted, marginTop:2}}>
            Calculadora Farmacológica Interativa
          </div>
          {fbUser && (
            <div style={{fontSize:10,color:"#10b981",display:"flex",alignItems:"center",gap:4,marginTop:3}}>
              ☁️ Sync ativo · {fbUser.displayName?.split(' ')[0]}
            </div>
          )}
        </div>
        <button onClick={() => setShowSettings(true)}
          style={{...ST.btn(COLORS.border), padding:"7px 12px", fontSize:18}}>
          ⚙️
        </button>
      </div>

      {/* ── Tabs ── */}
      <div style={{display:"flex",gap:6,marginBottom:16,flexWrap:"wrap"}}>
        {[
          { id:"log",     label:"📅 Diário"       },
          { id:"multi",   label:"🔬 Multi-Sim"    },
          { id:"sim",     label:"⚗️ Simulador PK" },
          { id:"history", label:"📊 Histórico"    },
        ].map(t => (
          <button key={t.id} onClick={() => setTab(t.id)} style={ST.tab(tab === t.id)}>
            {t.label}
          </button>
        ))}
      </div>

      {/* ── Tab: Log ── */}
      {tab === "log" && (
        <div>
          <div style={ST.grid} className="app-grid">
            {/* Left: calendar + form */}
            <div>
              <Calendar
                selectedDate={selectedDate}
                onSelectDate={setSelectedDate}
                loggedDays={loggedDays}
              />
              <LeftPanel
                selectedDate={selectedDate}
                dayData={dayData}
                onDayDataChange={setDayData}
                onSave={handleSave}
                onAiInsight={handleAiInsight}
                onAutoFill={handleAutoFill}
                isSaving={isSaving}
                isInsightLoading={isInsightLoading}
                isAutoFilling={isAutoFilling}
              />
            </div>

            {/* Right: AI insight + chart */}
            <div>
              {/* AI Insight card */}
              <div style={ST.card}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
                  <div style={ST.sectionTitle}>Insight IA — {selectedDate}</div>
                  {aiInsight && (
                    <button onClick={playInsightAudio}
                      style={{...ST.btn(isTtsPlaying ? COLORS.warning : COLORS.accent), padding:"4px 12px", fontSize:12}}>
                      {isTtsPlaying ? "⏹ Parar" : "🔊 Ouvir"}
                    </button>
                  )}
                </div>
                {isInsightLoading && (
                  <div style={{color:COLORS.muted,fontSize:13,textAlign:"center",padding:"24px 0"}}>
                    A gerar insight…
                  </div>
                )}
                {!isInsightLoading && aiInsight && (
                  <div style={{fontSize:13,lineHeight:1.7,color:COLORS.text,whiteSpace:"pre-wrap"}}>
                    {aiInsight}
                  </div>
                )}
                {!isInsightLoading && !aiInsight && (
                  <div style={{color:COLORS.muted,fontSize:12,textAlign:"center",padding:"24px 0"}}>
                    Clique em "🧠 Insight IA" para analisar o dia selecionado.
                  </div>
                )}
              </div>

              {/* PK/PD chart */}
              {dayData.substance && (
                <div style={ST.card}>
                  <div style={ST.sectionTitle}>Curva PK/PD — {dayData.substance}</div>
                  {(() => {
                    const doses = [
                      { amount: parseFloat(dayData.dose_mg) || 100, time_h: parseFloat(dayData.time_h) || 8 },
                      ...(dayData.extra_doses || []).map(d => ({ amount: d.amount, time_h: d.time_h }))
                    ];
                    const chartData = computePKPD(doses, {
                      ...DEFAULT_TOL,
                      half_life_h: 4,
                      current_tolerance: 1.0,
                    });
                    return (
                      <ResponsiveContainer width="100%" height={220}>
                        <ComposedChart data={chartData} margin={{top:5,right:10,left:-20,bottom:5}}>
                          <CartesianGrid strokeDasharray="3 3" stroke={COLORS.border} />
                          <XAxis dataKey="time" tickFormatter={v=>`${v}h`} tick={{fontSize:10,fill:COLORS.muted}} />
                          <YAxis tick={{fontSize:10,fill:COLORS.muted}} />
                          <Tooltip
                            contentStyle={{background:COLORS.card,border:`1px solid ${COLORS.border}`,borderRadius:8,fontSize:11}}
                            labelFormatter={v=>`Hora: ${v}h`}
                          />
                          <Legend wrapperStyle={{fontSize:11}} />
                          <Area type="monotone" dataKey="concentration" name="Conc." fill={COLORS.primary+"33"} stroke={COLORS.primary} strokeWidth={2} dot={false} />
                          <Line type="monotone" dataKey="effect" name="Efeito" stroke={COLORS.success} strokeWidth={2} dot={false} />
                          {doses.map((d, i) => (
                            <ReferenceLine key={i} x={d.time_h} stroke={COLORS.warning} strokeDasharray="4 4" label={{value:`T${i+1}`,fontSize:9,fill:COLORS.warning}} />
                          ))}
                        </ComposedChart>
                      </ResponsiveContainer>
                    );
                  })()}
                </div>
              )}

              {/* Recovery summary card */}
              <div style={ST.card}>
                <div style={ST.sectionTitle}>Resumo de Recuperação</div>
                <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8}}>
                  {[
                    { label:"Sono",      value:`${dayData.sleep_h||8}h`,              color: (dayData.sleep_h||8) >= 7 ? COLORS.success : COLORS.warning },
                    { label:"Stress",    value:`${Math.round((dayData.stress||0.5)*100)}%`, color: (dayData.stress||0.5) <= 0.4 ? COLORS.success : COLORS.danger  },
                    { label:"Nutrição",  value:`${Math.round((dayData.nutrition||0.8)*100)}%`, color: (dayData.nutrition||0.8) >= 0.7 ? COLORS.success : COLORS.warning },
                    { label:"Hidratação",value:`${Math.round((dayData.hydration||0.8)*100)}%`, color: (dayData.hydration||0.8) >= 0.7 ? COLORS.success : COLORS.warning },
                  ].map(item => (
                    <div key={item.label} style={{background:"#1a1a2e",borderRadius:8,padding:"10px 12px"}}>
                      <div style={{fontSize:10,color:COLORS.muted,marginBottom:3}}>{item.label}</div>
                      <div style={{fontSize:18,fontWeight:700,color:item.color}}>{item.value}</div>
                    </div>
                  ))}
                </div>
                {dayData.workout && dayData.workout !== "none" && (
                  <div style={{marginTop:8}}>
                    <span style={ST.badge(COLORS.accent)}>
                      {WORKOUT_TYPES.find(w=>w.value===dayData.workout)?.label || dayData.workout}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Tab: Multi-Sim ── */}
      {tab === "multi" && (
        <div>
          <div style={ST.grid} className="app-grid">
            {/* Left: substance inputs */}
            <div>
              <div style={ST.card}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
                  <div style={ST.sectionTitle}>Substâncias</div>
                  <button onClick={() => setMultiSubs(s => [...s, {
                    substance: "Nova", dose_mg: 100, time_h: 10, half_life_h: 4,
                    color: ["#f59e0b","#10b981","#ef4444","#06b6d4"][s.length % 4]
                  }])} style={{...ST.btn(COLORS.success), padding:"3px 10px", fontSize:11}}>
                    + Substância
                  </button>
                </div>
                {multiSubs.map((s, i) => (
                  <div key={i} style={{background:"#1a1a2e",borderRadius:8,padding:10,marginBottom:8,borderLeft:`3px solid ${s.color}`}}>
                    <div style={{display:"flex",justifyContent:"space-between",marginBottom:6}}>
                      <input style={{...ST.input,flex:1,marginRight:6}} value={s.substance}
                        onChange={e => setMultiSubs(ms => ms.map((m,j)=>j===i?{...m,substance:e.target.value}:m))}
                        placeholder="Nome" />
                      <button onClick={() => setMultiSubs(ms => ms.filter((_,j)=>j!==i))}
                        style={{...ST.btnD,padding:"4px 8px",fontSize:11}}>✕</button>
                    </div>
                    <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:6}}>
                      <div>
                        <label style={ST.label}>Dose (mg)</label>
                        <input style={ST.input} type="number" value={s.dose_mg}
                          onChange={e => setMultiSubs(ms => ms.map((m,j)=>j===i?{...m,dose_mg:parseFloat(e.target.value)}:m))} />
                      </div>
                      <div>
                        <label style={ST.label}>Hora (h)</label>
                        <input style={ST.input} type="number" min={0} max={24} step={0.5} value={s.time_h}
                          onChange={e => setMultiSubs(ms => ms.map((m,j)=>j===i?{...m,time_h:parseFloat(e.target.value)}:m))} />
                      </div>
                      <div>
                        <label style={ST.label}>Meia-vida (h)</label>
                        <input style={ST.input} type="number" min={0.5} step={0.5} value={s.half_life_h}
                          onChange={e => setMultiSubs(ms => ms.map((m,j)=>j===i?{...m,half_life_h:parseFloat(e.target.value)}:m))} />
                      </div>
                      <div>
                        <label style={ST.label}>Cor</label>
                        <input type="color" value={s.color}
                          onChange={e => setMultiSubs(ms => ms.map((m,j)=>j===i?{...m,color:e.target.value}:m))}
                          style={{width:"100%",height:34,borderRadius:6,border:"none",cursor:"pointer",background:"none"}} />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Right: chart */}
            <div>
              <div style={ST.card}>
                <div style={ST.sectionTitle}>Concentração ao Longo do Tempo</div>
                <ResponsiveContainer width="100%" height={300}>
                  <ComposedChart data={multiChartData} margin={{top:5,right:10,left:-20,bottom:5}}>
                    <CartesianGrid strokeDasharray="3 3" stroke={COLORS.border} />
                    <XAxis dataKey="time" tickFormatter={v=>`${v}h`} tick={{fontSize:10,fill:COLORS.muted}} />
                    <YAxis tick={{fontSize:10,fill:COLORS.muted}} />
                    <Tooltip contentStyle={{background:COLORS.card,border:`1px solid ${COLORS.border}`,borderRadius:8,fontSize:11}}
                      labelFormatter={v=>`Hora: ${v}h`} />
                    <Legend wrapperStyle={{fontSize:11}} />
                    {multiSubs.map(s => (
                      <Area key={s.substance} type="monotone" dataKey={s.substance}
                        fill={s.color+"33"} stroke={s.color} strokeWidth={2} dot={false} />
                    ))}
                    <Line type="monotone" dataKey="Total" stroke="#fff" strokeWidth={2} strokeDasharray="5 5" dot={false} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>

              {/* Peak info */}
              <div style={ST.card}>
                <div style={ST.sectionTitle}>Pico de Concentração</div>
                <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(120px,1fr))",gap:8}}>
                  {multiSubs.map(s => {
                    const lambda = Math.log(2) / s.half_life_h;
                    const peakTime = s.time_h;
                    const peakConc = s.dose_mg;
                    return (
                      <div key={s.substance} style={{background:"#1a1a2e",borderRadius:8,padding:"10px 12px",borderTop:`2px solid ${s.color}`}}>
                        <div style={{fontSize:11,fontWeight:700,color:s.color,marginBottom:4}}>{s.substance}</div>
                        <div style={{fontSize:10,color:COLORS.muted}}>Pico: {peakConc}mg @ {peakTime}h</div>
                        <div style={{fontSize:10,color:COLORS.muted}}>t½: {s.half_life_h}h</div>
                        <div style={{fontSize:10,color:COLORS.muted}}>λ: {lambda.toFixed(3)}/h</div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Tab: Simulator ── */}
      {tab === "sim" && (
        <div>
          <div style={ST.grid} className="app-grid">
            {/* Left: params */}
            <div>
              <div style={ST.card}>
                <div style={ST.sectionTitle}>Parâmetros PK/PD</div>

                <label style={ST.label}>Meia-vida (h): {simParams.half_life_h}h</label>
                <input style={{...ST.input,marginBottom:8}} type="range" min={0.5} max={24} step={0.5}
                  value={simParams.half_life_h}
                  onChange={e => setSimParams(p=>({...p,half_life_h:parseFloat(e.target.value)}))} />

                <label style={ST.label}>Efeito pico: {simParams.peak_effect}</label>
                <input style={{...ST.input,marginBottom:8}} type="range" min={0.1} max={2} step={0.05}
                  value={simParams.peak_effect}
                  onChange={e => setSimParams(p=>({...p,peak_effect:parseFloat(e.target.value)}))} />

                <label style={ST.label}>Tolerância atual: {simParams.current_tolerance}</label>
                <input style={{...ST.input,marginBottom:8}} type="range" min={0.5} max={5} step={0.1}
                  value={simParams.current_tolerance}
                  onChange={e => setSimParams(p=>({...p,current_tolerance:parseFloat(e.target.value)}))} />

                <label style={ST.label}>Tolerância basal: {simParams.baseline_tolerance}</label>
                <input style={{...ST.input,marginBottom:8}} type="range" min={0.5} max={3} step={0.1}
                  value={simParams.baseline_tolerance}
                  onChange={e => setSimParams(p=>({...p,baseline_tolerance:parseFloat(e.target.value)}))} />

                <label style={ST.label}>Taxa de recuperação: {simParams.recovery_rate}</label>
                <input style={{...ST.input,marginBottom:8}} type="range" min={0.01} max={0.3} step={0.01}
                  value={simParams.recovery_rate}
                  onChange={e => setSimParams(p=>({...p,recovery_rate:parseFloat(e.target.value)}))} />

                <label style={ST.label}>Slope dose-resposta: {simParams.dose_response_slope}</label>
                <input style={{...ST.input,marginBottom:8}} type="range" min={0.1} max={3} step={0.1}
                  value={simParams.dose_response_slope}
                  onChange={e => setSimParams(p=>({...p,dose_response_slope:parseFloat(e.target.value)}))} />
              </div>

              <div style={ST.card}>
                <div style={ST.sectionTitle}>Parâmetros de Recuperação</div>

                <label style={ST.label}>Sono: {simRecovery.sleep_h}h</label>
                <input style={{...ST.input,marginBottom:8}} type="range" min={0} max={12} step={0.5}
                  value={simRecovery.sleep_h}
                  onChange={e => setSimRecovery(r=>({...r,sleep_h:parseFloat(e.target.value)}))} />

                <label style={ST.label}>Stress: {Math.round(simRecovery.stress*100)}%</label>
                <input style={{...ST.input,marginBottom:8}} type="range" min={0} max={1} step={0.05}
                  value={simRecovery.stress}
                  onChange={e => setSimRecovery(r=>({...r,stress:parseFloat(e.target.value)}))} />

                <label style={ST.label}>Nutrição: {Math.round(simRecovery.nutrition*100)}%</label>
                <input style={{...ST.input,marginBottom:8}} type="range" min={0} max={1} step={0.05}
                  value={simRecovery.nutrition}
                  onChange={e => setSimRecovery(r=>({...r,nutrition:parseFloat(e.target.value)}))} />

                <label style={ST.label}>Hidratação: {Math.round(simRecovery.hydration*100)}%</label>
                <input style={{...ST.input,marginBottom:8}} type="range" min={0} max={1} step={0.05}
                  value={simRecovery.hydration}
                  onChange={e => setSimRecovery(r=>({...r,hydration:parseFloat(e.target.value)}))} />
              </div>

              <button onClick={handleSimAiOptimize} disabled={isSimAiLoading}
                style={{...ST.btn(COLORS.secondary),width:"100%",marginBottom:12}}>
                {isSimAiLoading ? "A otimizar…" : "🤖 Otimizar com IA"}
              </button>

              {simAiResult && (
                <div style={{...ST.card,borderColor:COLORS.secondary+"66"}}>
                  <div style={ST.sectionTitle}>Recomendação IA</div>
                  <div style={{fontSize:12,lineHeight:1.6,color:COLORS.text,whiteSpace:"pre-wrap"}}>{simAiResult}</div>
                </div>
              )}

              {/* Tolerance recovery preview */}
              <div style={ST.card}>
                <div style={ST.sectionTitle}>Previsão Recuperação Tolerância</div>
                <div style={{fontSize:13,color:COLORS.text}}>
                  Tolerância após recuperação:{" "}
                  <strong style={{color:COLORS.success}}>
                    {computeToleranceFromParams(simParams, simRecovery).toFixed(3)}
                  </strong>
                </div>
                <div style={{fontSize:11,color:COLORS.muted,marginTop:4}}>
                  (baseado nos parâmetros de recuperação acima)
                </div>
              </div>
            </div>

            {/* Right: chart */}
            <div>
              <div style={ST.card}>
                <div style={ST.sectionTitle}>Simulação PK/PD (dose de 100mg)</div>
                <ResponsiveContainer width="100%" height={300}>
                  <ComposedChart data={simChartData} margin={{top:5,right:10,left:-20,bottom:5}}>
                    <CartesianGrid strokeDasharray="3 3" stroke={COLORS.border} />
                    <XAxis dataKey="time" tickFormatter={v=>`${v}h`} tick={{fontSize:10,fill:COLORS.muted}} />
                    <YAxis tick={{fontSize:10,fill:COLORS.muted}} />
                    <Tooltip contentStyle={{background:COLORS.card,border:`1px solid ${COLORS.border}`,borderRadius:8,fontSize:11}}
                      labelFormatter={v=>`Hora: ${v}h`} />
                    <Legend wrapperStyle={{fontSize:11}} />
                    <Area type="monotone" dataKey="concentration" name="Concentração"
                      fill={COLORS.primary+"33"} stroke={COLORS.primary} strokeWidth={2} dot={false} />
                    <Line type="monotone" dataKey="effect" name="Efeito"
                      stroke={COLORS.success} strokeWidth={2} dot={false} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>

              {/* Param summary */}
              <div style={ST.card}>
                <div style={ST.sectionTitle}>Resumo Parâmetros</div>
                <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8}}>
                  {[
                    { label:"Meia-vida",        value:`${simParams.half_life_h}h`              },
                    { label:"Efeito pico",       value:simParams.peak_effect.toFixed(2)          },
                    { label:"Tolerância atual",  value:simParams.current_tolerance.toFixed(2)    },
                    { label:"Tolerância basal",  value:simParams.baseline_tolerance.toFixed(2)   },
                    { label:"Taxa recuperação",  value:simParams.recovery_rate.toFixed(3)        },
                    { label:"Slope DR",          value:simParams.dose_response_slope.toFixed(2)  },
                  ].map(item => (
                    <div key={item.label} style={{background:"#1a1a2e",borderRadius:8,padding:"8px 10px"}}>
                      <div style={{fontSize:10,color:COLORS.muted,marginBottom:2}}>{item.label}</div>
                      <div style={{fontSize:16,fontWeight:700,color:COLORS.accent}}>{item.value}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Tab: History ── */}
      {tab === "history" && (
        <div>
          <div style={{...ST.card,marginBottom:14}}>
            <div style={ST.sectionTitle}>Histórico de Registos (últimos 60)</div>
            {history.length === 0 && (
              <div style={{color:COLORS.muted,fontSize:13,textAlign:"center",padding:"24px 0"}}>
                Nenhum registo encontrado.
              </div>
            )}
            {history.length > 0 && (
              <>
                {/* Mood chart */}
                <div style={{marginBottom:16}}>
                  <div style={{fontSize:11,color:COLORS.muted,marginBottom:6}}>Evolução do Humor</div>
                  <ResponsiveContainer width="100%" height={160}>
                    <ComposedChart data={[...history].reverse()} margin={{top:5,right:10,left:-20,bottom:5}}>
                      <CartesianGrid strokeDasharray="3 3" stroke={COLORS.border} />
                      <XAxis dataKey="date" tick={{fontSize:9,fill:COLORS.muted}} tickFormatter={v=>v.slice(5)} />
                      <YAxis domain={[1,10]} tick={{fontSize:9,fill:COLORS.muted}} />
                      <Tooltip contentStyle={{background:COLORS.card,border:`1px solid ${COLORS.border}`,borderRadius:8,fontSize:11}} />
                      <Legend wrapperStyle={{fontSize:11}} />
                      <Line type="monotone" dataKey="mood_before" name="Humor antes"
                        stroke={COLORS.warning} strokeWidth={2} dot={{r:3}} connectNulls />
                      <Line type="monotone" dataKey="mood_after" name="Humor depois"
                        stroke={COLORS.success} strokeWidth={2} dot={{r:3}} connectNulls />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>

                {/* Dose bar chart */}
                <div style={{marginBottom:16}}>
                  <div style={{fontSize:11,color:COLORS.muted,marginBottom:6}}>Dose por Dia (mg)</div>
                  <ResponsiveContainer width="100%" height={120}>
                    <BarChart data={[...history].reverse()} margin={{top:5,right:10,left:-20,bottom:5}}>
                      <CartesianGrid strokeDasharray="3 3" stroke={COLORS.border} />
                      <XAxis dataKey="date" tick={{fontSize:9,fill:COLORS.muted}} tickFormatter={v=>v.slice(5)} />
                      <YAxis tick={{fontSize:9,fill:COLORS.muted}} />
                      <Tooltip contentStyle={{background:COLORS.card,border:`1px solid ${COLORS.border}`,borderRadius:8,fontSize:11}} />
                      <Bar dataKey="dose_mg" name="Dose (mg)" fill={COLORS.primary} radius={[3,3,0,0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>

                {/* Table */}
                <div style={{overflowX:"auto"}}>
                  <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
                    <thead>
                      <tr style={{borderBottom:`1px solid ${COLORS.border}`}}>
                        {["Data","Substância","Dose","Hora","Humor↑","Sono","Notas"].map(h=>(
                          <th key={h} style={{textAlign:"left",padding:"6px 8px",color:COLORS.muted,fontWeight:600,fontSize:11}}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {history.map(row => (
                        <tr key={row.date} style={{borderBottom:`1px solid ${COLORS.border}22`,cursor:"pointer"}}
                          onClick={() => { setSelectedDate(row.date); setTab("log"); }}>
                          <td style={{padding:"6px 8px",color:COLORS.accent}}>{row.date}</td>
                          <td style={{padding:"6px 8px"}}>{row.substance || "—"}</td>
                          <td style={{padding:"6px 8px"}}>{row.dose_mg ? `${row.dose_mg}mg` : "—"}</td>
                          <td style={{padding:"6px 8px"}}>{row.time_h != null ? `${row.time_h}h` : "—"}</td>
                          <td style={{padding:"6px 8px"}}>
                            {row.mood_before!=null && row.mood_after!=null ? (
                              <span style={{color: row.mood_after >= row.mood_before ? COLORS.success : COLORS.danger}}>
                                {row.mood_before}→{row.mood_after}
                              </span>
                            ) : "—"}
                          </td>
                          <td style={{padding:"6px 8px"}}>{row.sleep_h != null ? `${row.sleep_h}h` : "—"}</td>
                          <td style={{padding:"6px 8px",color:COLORS.muted,maxWidth:180,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>
                            {row.notes || "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ── Settings Modal ── */}
      {showSettings && (
        <div style={{
          position:"fixed",inset:0,background:"#000a",zIndex:1000,
          display:"flex",alignItems:"center",justifyContent:"center",padding:16
        }} onClick={() => setShowSettings(false)}>
          <div style={{
            background:COLORS.card,border:`1px solid ${COLORS.border}`,
            borderRadius:16,padding:24,width:"100%",maxWidth:480,
            maxHeight:"90vh",overflowY:"auto"
          }} onClick={e => e.stopPropagation()}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:20}}>
              <h2 style={{margin:0,fontSize:16,fontWeight:700}}>⚙️ Configurações</h2>
              <button onClick={()=>setShowSettings(false)} style={{...ST.btnD,padding:"4px 10px"}}>✕</button>
            </div>

            {/* API Key */}
            <label style={ST.label}>Gemini API Key</label>
            <input type="password" value={apiInput} onChange={e=>setApiInput(e.target.value)}
              style={{...ST.input, marginBottom:8}}
              placeholder="AIza…" />

            {/* Model selector */}
            <label style={ST.label}>Modelo Gemini</label>
            <select value={modelInput} onChange={e=>setModelInput(e.target.value)}
              style={{...ST.select, marginBottom:8}}>
              <option value="gemini-2.0-flash">gemini-2.0-flash — Padrão (Rápido)</option>
              <option value="gemini-2.0-flash-thinking-exp">gemini-2.0-flash-thinking-exp — Raciocínio Profundo</option>
              <option value="gemini-1.5-pro">gemini-1.5-pro — Pro (Robusto)</option>
              <option value="custom">Personalizado...</option>
            </select>
            {modelInput === "custom" && (
              <input type="text" placeholder="ex: gemini-2.5-pro-exp"
                style={{...ST.input, marginBottom:16, fontFamily:"monospace"}}
                onChange={e=>setModelInput(e.target.value)} />
            )}

            <button
              onClick={() => {
                localStorage.setItem("gemini_api_key", apiInput.trim());
                localStorage.setItem("gemini_model", modelInput);
                setShowSettings(false);
              }}
              style={{...ST.btn(COLORS.success), width:"100%", marginBottom:20}}>
              Guardar Credenciais
            </button>

            {/* Firebase sync section */}
            <div style={{borderTop:`1px solid ${COLORS.border}`, paddingTop:16, marginBottom:20}}>
              <h3 style={{fontSize:13,color:"#e2e8f0",marginTop:0,marginBottom:6}}>☁️ Sincronização Cross-Device</h3>
              <p style={{fontSize:10,color:"#64748b",marginBottom:10,lineHeight:1.5}}>
                Cole o JSON de configuração do seu projeto Firebase (Console → Project Settings → General).
                Não é um segredo: pode ser armazenado localmente.
              </p>
              <textarea value={fbConfigInput} onChange={e=>setFbConfigInput(e.target.value)}
                style={{...ST.input, height:72, fontFamily:"monospace", fontSize:10, marginBottom:8, resize:"vertical"}}
                placeholder={'{\n  "apiKey": "...",\n  "authDomain": "...",\n  "projectId": "..."\n}'} />
              <button onClick={handleApplyFbConfig}
                style={{...ST.btn("#6366f1"), width:"100%", marginBottom:8}}>
                Aplicar Config Firebase
              </button>
              {fbConfigApplied && !fbUser && (
                <button onClick={handleGoogleLogin}
                  style={{...ST.btn("#4285F4"), width:"100%"}}>
                  🔐 Entrar com Google
                </button>
              )}
              {fbUser && (
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"8px 12px",background:"#1e2a1e",borderRadius:6,border:"1px solid #10b98144"}}>
                  <div>
                    <div style={{fontSize:11,color:"#4ade80",fontWeight:600}}>{fbUser.displayName}</div>
                    <div style={{fontSize:10,color:"#64748b"}}>{fbUser.email}</div>
                  </div>
                  <button onClick={handleGoogleLogout} style={ST.btnD}>Sair</button>
                </div>
              )}
              <p style={{fontSize:9,color:"#475569",marginTop:8,lineHeight:1.4}}>
                Regras de Segurança Firestore: <code style={{color:"#94a3b8"}}>allow read, write: if request.auth != null && request.auth.uid == userId;</code>
              </p>
            </div>

            {/* Backup / Restore */}
            <div style={{borderTop:`1px solid ${COLORS.border}`, paddingTop:16}}>
              <h3 style={{fontSize:13,color:"#e2e8f0",marginTop:0,marginBottom:10}}>📦 Backup e Restauro</h3>
              <div style={{display:"flex",gap:8}}>
                <button onClick={handleBackup}
                  style={{...ST.btn(COLORS.accent), flex:1}}>
                  ⬇️ Exportar
                </button>
                <button onClick={handleRestore}
                  style={{...ST.btn(COLORS.warning), flex:1}}>
                  ⬆️ Importar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
