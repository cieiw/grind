"use client";
/* eslint-disable react-hooks/refs -- dnd-kit exposes callback refs and listeners for sortable elements. */

import { CSSProperties, FormEvent, KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { DndContext, DragEndEvent, KeyboardSensor, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { arrayMove, rectSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { getSupabaseBrowserClient } from "@/lib/supabase";

type Task = { id: string; label: string; done: boolean };
type Group = { id: string; title: string; tasks: Task[] };
type Habit = { id: string; label: string };
type Sticky = { id: string; text: string; expiresAt: string };
type AppData = {
  tasks: Record<string, Group[]>; habits: Habit[]; habitChecks: Record<string, string[]>;
  summaries: Record<string, string>; accent: string; stickies: Sticky[];
};

const uid = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
const localDateKey = (date: Date) => {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
};
const parseDate = (value: string) => new Date(`${value}T12:00:00`);

const defaultGroups = (): Group[] => [
  { id: uid(), title: "Prioridades", tasks: [{ id: uid(), label: "", done: false }] },
];
const initialData = (): AppData => ({
  tasks: {}, habits: ["Treinar", "Leitura", "Planejar amanhã"].map((label) => ({ id: uid(), label })),
  habitChecks: {}, summaries: {}, accent: "#c9ff70", stickies: [],
});

function addDuration(value: number, unit: "days" | "weeks" | "months") {
  const date = new Date();
  if (unit === "months") date.setMonth(date.getMonth() + value);
  else date.setDate(date.getDate() + value * (unit === "weeks" ? 7 : 1));
  return date.toISOString();
}

function remainingLabel(expiresAt: string) {
  const days = Math.max(0, Math.ceil((new Date(expiresAt).getTime() - Date.now()) / 86400000));
  if (days === 0) return "termina hoje";
  return `${days}d restantes`;
}

function accentInk(hex: string) {
  const value = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((index) => parseInt(value.slice(index, index + 2), 16));
  return (r * 299 + g * 587 + b * 114) / 1000 > 145 ? "#101312" : "#ffffff";
}

function Icon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 5H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h4"/><path d="M14 8l4 4-4 4M18 12H9"/></svg>;
}

function pendingFirst<T extends { done: boolean }>(items: T[]) {
  return [...items].sort((a, b) => Number(a.done) - Number(b.done));
}

function SortableItem({ id, className, children }: { id: string; className?: string; children: (handle: { attributes: ReturnType<typeof useSortable>["attributes"]; listeners: ReturnType<typeof useSortable>["listeners"] }) => React.ReactNode }) {
  const sortable = useSortable({ id });
  const style = { transform: CSS.Transform.toString(sortable.transform), transition: sortable.transition };
  return <div ref={sortable.setNodeRef} style={style} className={className}>{children({ attributes: sortable.attributes, listeners: sortable.listeners })}</div>;
}

export default function Home() {
  const today = localDateKey(new Date());
  const [loaded, setLoaded] = useState(false);
  const [databaseUserId, setDatabaseUserId] = useState<string | null>(null);
  const [databaseReady, setDatabaseReady] = useState(false);
  const [databaseStatus, setDatabaseStatus] = useState<"connecting" | "saving" | "saved" | "error">("connecting");
  const [databaseError, setDatabaseError] = useState("");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authMessage, setAuthMessage] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [data, setDataState] = useState<AppData>(() => initialData());
  const dataRef = useRef(data);
  const saveTimerRef = useRef<number | null>(null);
  const summaryRef = useRef<HTMLTextAreaElement | null>(null);
  const [selectedDate, setSelectedDate] = useState(today);
  const [cursor, setCursor] = useState(() => new Date());
  const [accent, setAccent] = useState("#c9ff70");
  const [habitName, setHabitName] = useState("");
  const [stickyText, setStickyText] = useState("");
  const [stickyDuration, setStickyDuration] = useState(1);
  const [stickyUnit, setStickyUnit] = useState<"days" | "weeks" | "months">("weeks");
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 7 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));

  function setData(nextState: AppData | ((current: AppData) => AppData)) {
    const next = typeof nextState === "function" ? nextState(dataRef.current) : nextState;
    dataRef.current = next;
    setDataState(next);
    if (!loaded || !databaseUserId || !databaseReady) return;
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    setDatabaseStatus("saving");
    saveTimerRef.current = window.setTimeout(() => { void (async () => {
      const supabase = getSupabaseBrowserClient();
      if (!supabase) return;
      const result = await supabase.from("notes_states").upsert({ user_id: databaseUserId, data: next, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
      if (result.error) { setDatabaseStatus("error"); setDatabaseError(result.error.message); return; }
      setDatabaseStatus("saved"); setDatabaseError("");
    })(); }, 500);
  }

  function resizeSummary(element: HTMLTextAreaElement) {
    element.style.height = "72px";
    element.style.height = `${Math.max(72, element.scrollHeight)}px`;
  }

  function reorderGroups(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    updateGroups((current) => arrayMove(current, current.findIndex((item) => item.id === active.id), current.findIndex((item) => item.id === over.id)));
  }

  function reorderTasks(groupId: string, event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    updateGroups((current) => current.map((group) => group.id !== groupId ? group : { ...group, tasks: arrayMove(group.tasks, group.tasks.findIndex((item) => item.id === active.id), group.tasks.findIndex((item) => item.id === over.id)) }));
  }

  function reorderHabits(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setData((current) => ({ ...current, habits: arrayMove(current.habits, current.habits.findIndex((item) => item.id === active.id), current.habits.findIndex((item) => item.id === over.id)) }));
  }

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const saved = (localStorage.getItem("notes-v2") ?? localStorage.getItem("grind-v2"));
      if (saved) {
        try { const parsed = JSON.parse(saved) as AppData; dataRef.current = parsed; setDataState(parsed); setAccent(parsed.accent ?? ((localStorage.getItem("notes-accent") ?? localStorage.getItem("grind-accent")) || "#c9ff70")); } catch { /* mantém a base inicial */ }
      } else {
        const legacy = localStorage.getItem("discipline-data");
        if (legacy) {
          try {
            const old = JSON.parse(legacy) as Record<string, { groups?: Group[]; habits?: Array<Habit & { done: boolean }> }>;
            const migrated = initialData();
            for (const [date, record] of Object.entries(old)) {
              if (record.groups) migrated.tasks[date] = record.groups;
              if (record.habits) migrated.habitChecks[date] = record.habits.filter((habit) => habit.done).map((habit) => habit.id);
            }
            const firstHabits = Object.values(old).find((record) => record.habits?.length)?.habits;
            if (firstHabits) migrated.habits = firstHabits.map(({ id, label }) => ({ id, label }));
            dataRef.current = migrated; setDataState(migrated);
          } catch { /* ignora dados antigos inválidos */ }
        }
      }
      setAccent((current) => current || (localStorage.getItem("notes-accent") ?? localStorage.getItem("grind-accent")) || "#c9ff70");

      const supabase = getSupabaseBrowserClient();
      if (!supabase) {
        setLoaded(true);
        return;
      }

      void (async () => {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) {
          setLoaded(true);
          return;
        }

        setDatabaseUserId(user.id);
        setLoaded(true);
      })();
    });
    // Busca uma versão nova do worker em toda abertura para que um deploy não
    // fique preso no cache do navegador.
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).catch(() => undefined);
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => { if (loaded) localStorage.setItem("notes-v2", JSON.stringify(data)); }, [data, loaded]);
  useEffect(() => {
    if (!loaded || !databaseUserId || databaseReady) return;
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    void (async () => {
      setDatabaseStatus("connecting"); setDatabaseError("");
      const result = await supabase.from("notes_states").select("data").eq("user_id", databaseUserId).maybeSingle();
      if (result.error) {
        setDatabaseStatus("error"); setDatabaseError(result.error.message); return;
      }
      if (result.data?.data && Object.keys(result.data.data as object).length) {
        const remoteData = result.data.data as AppData;
        dataRef.current = remoteData; setDataState(remoteData);
        setAccent(remoteData.accent ?? "#c9ff70");
      } else {
        const write = await supabase.from("notes_states").upsert({ user_id: databaseUserId, data: dataRef.current, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
        if (write.error) {
          setDatabaseStatus("error"); setDatabaseError(write.error.message); return;
        }
      }
      setDatabaseReady(true); setDatabaseStatus("saved");
    })();
  }, [data, databaseReady, databaseUserId, loaded]);
  useEffect(() => { if (loaded) localStorage.setItem("notes-accent", accent); }, [accent, loaded]);
  useEffect(() => { const frame = requestAnimationFrame(() => { if (summaryRef.current) resizeSummary(summaryRef.current); }); return () => cancelAnimationFrame(frame); }, [data.summaries, selectedDate]);

  const groups = data.tasks[selectedDate] ?? defaultGroups();
  const pendingTaskCount = groups.reduce((total, group) => total + group.tasks.filter((task) => task.label.trim() && !task.done).length, 0);
  const checkedHabits = data.habitChecks[selectedDate] ?? [];
  const monthDays = useMemo(() => {
    const start = new Date(cursor.getFullYear(), cursor.getMonth(), 1).getDay();
    const count = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate();
    return Array.from({ length: start + count }, (_, index) => index < start ? null : new Date(cursor.getFullYear(), cursor.getMonth(), index - start + 1));
  }, [cursor]);
  const activeStickies = data.stickies.filter((item) => new Date(item.expiresAt).getTime() > parseDate(today).getTime());
  function updateGroups(transform: (current: Group[]) => Group[]) {
    setData((current) => ({ ...current, tasks: { ...current.tasks, [selectedDate]: transform(current.tasks[selectedDate] ?? defaultGroups()) } }));
  }
  function rolloverPendingTasks() {
    if (!pendingTaskCount) return;
    const destination = parseDate(selectedDate);
    destination.setDate(destination.getDate() + 1);
    const destinationDate = localDateKey(destination);

    setData((current) => {
      const sourceGroups = current.tasks[selectedDate] ?? defaultGroups();
      const destinationGroups = [...(current.tasks[destinationDate] ?? [])];

      for (const sourceGroup of sourceGroups) {
        const pending = sourceGroup.tasks
          .filter((task) => task.label.trim() && !task.done)
          .map((task) => ({ ...task, id: uid(), done: false }));
        if (!pending.length) continue;

        const existingIndex = destinationGroups.findIndex((group) => group.title === sourceGroup.title);
        if (existingIndex >= 0) {
          const existing = destinationGroups[existingIndex];
          destinationGroups[existingIndex] = { ...existing, tasks: [...existing.tasks, ...pending] };
        } else {
          destinationGroups.push({ id: uid(), title: sourceGroup.title, tasks: pending });
        }
      }

      const sourceAfterMove = sourceGroups.map((group) => ({
        ...group,
        tasks: group.tasks.filter((task) => task.done || !task.label.trim()),
      }));

      return {
        ...current,
        tasks: { ...current.tasks, [selectedDate]: sourceAfterMove, [destinationDate]: destinationGroups },
      };
    });

    setSelectedDate(destinationDate);
    setCursor(new Date(destination.getFullYear(), destination.getMonth(), 1));
  }
  function addTaskAfter(event: KeyboardEvent<HTMLInputElement>, groupId: string, taskId: string) {
    if (event.key !== "Enter") return;
    event.preventDefault(); const nextId = uid();
    updateGroups((current) => current.map((group) => group.id === groupId ? { ...group, tasks: group.tasks.flatMap((task) => task.id === taskId ? [task, { id: nextId, label: "", done: false }] : [task]) } : group));
    requestAnimationFrame(() => document.getElementById(nextId)?.focus());
  }
  function habitStreak(habitId: string) {
    let count = 0; const cursorDate = parseDate(today);
    if (!(data.habitChecks[localDateKey(cursorDate)] ?? []).includes(habitId)) cursorDate.setDate(cursorDate.getDate() - 1);
    while ((data.habitChecks[localDateKey(cursorDate)] ?? []).includes(habitId)) { count++; cursorDate.setDate(cursorDate.getDate() - 1); }
    return count;
  }
  function createSticky(event: FormEvent) {
    event.preventDefault(); if (!stickyText.trim()) return;
    setData((current) => ({ ...current, stickies: [...activeStickies, { id: uid(), text: stickyText.trim(), expiresAt: addDuration(stickyDuration, stickyUnit) }] }));
    setStickyText("");
  }
  async function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    setAuthBusy(true); setAuthMessage("");
    const result = await supabase.auth.signInWithPassword({ email: authEmail.trim(), password: authPassword });
    setAuthBusy(false);
    if (result.error) { setAuthMessage(result.error.message); return; }
    if (!result.data.user || !result.data.session) { setAuthMessage("Não foi possível entrar. Confira seu e-mail e senha."); return; }
    setDatabaseReady(false); setDatabaseStatus("connecting"); setDatabaseError(""); setDatabaseUserId(result.data.user.id); setAuthPassword("");
  }
  async function signOut() {
    const supabase = getSupabaseBrowserClient();
    if (supabase) await supabase.auth.signOut();
    setDatabaseReady(false); setDatabaseStatus("connecting"); setDatabaseError(""); setDatabaseUserId(null); setAuthPassword("");
  }

  if (!loaded) return <main className="loading-state">Carregando…</main>;
  const supabaseConfigured = Boolean(getSupabaseBrowserClient());
  if (!supabaseConfigured) return <main className="auth-shell"><section className="auth-card"><span className="auth-mark" aria-hidden="true" /><h1>Conexão pendente</h1><p>Configure as variáveis públicas do Supabase para liberar o login e seus dados salvos.</p><code>NEXT_PUBLIC_SUPABASE_URL<br/>NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code></section></main>;
  if (supabaseConfigured && !databaseUserId) return <main className="auth-shell">
    <form className="auth-card" onSubmit={authenticate}>
      <span className="auth-mark" aria-hidden="true" />
      <h1>Entrar no Notes</h1>
      <p>Entre para acessar seus dados salvos.</p>
      <label>Usuário (e-mail)<input type="email" autoComplete="email" value={authEmail} onChange={(event) => setAuthEmail(event.target.value)} required placeholder="voce@exemplo.com" /></label>
      <label>Senha<input type="password" autoComplete="current-password" minLength={6} value={authPassword} onChange={(event) => setAuthPassword(event.target.value)} required placeholder="Sua senha" /></label>
      {authMessage ? <p className="auth-message">{authMessage}</p> : null}
      <button className="primary auth-submit" disabled={authBusy}>{authBusy ? "Aguarde…" : "Entrar"}</button>
    </form>
  </main>;
  const themeStyle = { "--accent": accent, "--accent-ink": accentInk(accent) } as CSSProperties;

  return <main className="app-shell" style={themeStyle}>
    <header className="topbar">
      <a className="app-brand" href="/" aria-label="Notes - início"><span className="logo-image" aria-hidden="true" /><span>Notes</span></a>
      <div className="top-actions"><span className="selected-date">{parseDate(selectedDate).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "short" })}</span>{databaseStatus === "error" ? <span className="database-status error" title={databaseError}>erro ao salvar</span> : null}<label className="color-control" title="Cor do aplicativo"><input type="color" value={accent} onInput={(event) => { const nextAccent = event.currentTarget.value; setAccent(nextAccent); setData((current) => ({ ...current, accent: nextAccent })); }} aria-label="Cor do aplicativo" /></label>{supabaseConfigured ? <button className="logout-button" onClick={signOut} aria-label="Sair" title="Sair"><Icon/></button> : null}</div>
    </header>

    <div className="today-view">
      <div className="task-workspace">
        <section className="panel daily-summary">
          <textarea ref={summaryRef} value={data.summaries?.[selectedDate] ?? ""} onInput={(event) => resizeSummary(event.currentTarget)} onChange={(event) => setData((current) => ({ ...current, summaries: { ...(current.summaries ?? {}), [selectedDate]: event.target.value } }))} placeholder="Escreva o que importa hoje: foco, decisões, aprendizados ou próximos passos." aria-label="Resumo do dia" />
        </section>
        <section className="tasks-section">
        <DndContext sensors={sensors} onDragEnd={reorderGroups}><SortableContext items={groups.map((group) => group.id)} strategy={rectSortingStrategy}><div className="group-grid">{groups.map((group) => <SortableItem id={group.id} key={group.id}>{groupHandle => <article className="task-group">
          <div className="group-title"><button className="drag-handle" {...groupHandle.attributes} {...groupHandle.listeners} aria-label="Arrastar grupo">⠿</button><input value={group.title} onChange={(event) => updateGroups((current) => current.map((item) => item.id === group.id ? { ...item, title: event.target.value } : item))} aria-label="Nome do grupo"/><button onClick={() => updateGroups((current) => current.filter((item) => item.id !== group.id))} aria-label="Excluir grupo">×</button></div>
          <DndContext sensors={sensors} onDragEnd={(event) => reorderTasks(group.id, event)}><SortableContext items={group.tasks.map((task) => task.id)} strategy={verticalListSortingStrategy}><div className="task-list">{pendingFirst(group.tasks).map((task) => <SortableItem id={task.id} className={`task-row ${task.done ? "checked" : ""}`} key={task.id}>{taskHandle => <><button className="drag-handle" {...taskHandle.attributes} {...taskHandle.listeners} aria-label="Arrastar tarefa">⠿</button><button className="check" onClick={() => updateGroups((current) => current.map((item) => item.id === group.id ? { ...item, tasks: pendingFirst(item.tasks.map((row) => row.id === task.id ? { ...row, done: !row.done } : row)) } : item))} aria-label="Concluir tarefa">✓</button><input id={task.id} value={task.label} placeholder="Escreva uma tarefa" onChange={(event) => updateGroups((current) => current.map((item) => item.id === group.id ? { ...item, tasks: item.tasks.map((row) => row.id === task.id ? { ...row, label: event.target.value } : row) } : item))} onKeyDown={(event) => addTaskAfter(event, group.id, task.id)}/><button className="quiet-delete" onClick={() => updateGroups((current) => current.map((item) => item.id === group.id ? { ...item, tasks: item.tasks.filter((row) => row.id !== task.id) } : item))} aria-label="Excluir tarefa">×</button></>}</SortableItem>)}</div></SortableContext></DndContext>
          <button className="text-button" onClick={() => { const id = uid(); updateGroups((current) => current.map((item) => item.id === group.id ? { ...item, tasks: [...item.tasks, { id, label: "", done: false }] } : item)); requestAnimationFrame(() => document.getElementById(id)?.focus()); }}>+ tarefa</button>
        </article>}</SortableItem>)}</div></SortableContext></DndContext>
        <div className="section-actions task-actions"><button className="rollover-button" disabled={!pendingTaskCount} onClick={rolloverPendingTasks} title="Mover tarefas não concluídas para o dia seguinte"><span>{pendingTaskCount || ""}</span> pendentes → amanhã</button><button className="primary compact-button" onClick={() => updateGroups((current) => [...current, { id: uid(), title: "Novo grupo", tasks: [{ id: uid(), label: "", done: false }] }])}>+ grupo</button></div>
        </section>
      </div>

      <div className="daily-grid">
        <section className="panel habits-panel">
          <div className="section-line"><span className="count-pill">{checkedHabits.length}/{data.habits.length}</span></div>
          <DndContext sensors={sensors} onDragEnd={reorderHabits}><SortableContext items={data.habits.map((habit) => habit.id)} strategy={verticalListSortingStrategy}><div className="habit-list">{[...data.habits].sort((a, b) => Number(checkedHabits.includes(a.id)) - Number(checkedHabits.includes(b.id))).map((habit) => <SortableItem id={habit.id} className={`habit-row ${checkedHabits.includes(habit.id) ? "checked" : ""}`} key={habit.id}>{habitHandle => <><button className="drag-handle" {...habitHandle.attributes} {...habitHandle.listeners} aria-label="Arrastar hábito">⠿</button><input id={`habit-${habit.id}`} type="checkbox" checked={checkedHabits.includes(habit.id)} onChange={() => setData((current) => { const currentChecks = current.habitChecks[selectedDate] ?? []; const nextChecks = currentChecks.includes(habit.id) ? currentChecks.filter((id) => id !== habit.id) : [...currentChecks, habit.id]; return { ...current, habits: [...current.habits].sort((a, b) => Number(nextChecks.includes(a.id)) - Number(nextChecks.includes(b.id))), habitChecks: { ...current.habitChecks, [selectedDate]: nextChecks } }; })}/><label htmlFor={`habit-${habit.id}`} className="check">✓</label><span>{habit.label}</span><small>{habitStreak(habit.id)}d</small><button onClick={() => setData((current) => ({ ...current, habits: current.habits.filter((item) => item.id !== habit.id) }))}>×</button></>}</SortableItem>)}</div></SortableContext></DndContext>
          <form className="inline-add" onSubmit={(event) => { event.preventDefault(); if (!habitName.trim()) return; setData((current) => ({ ...current, habits: [...current.habits, { id: uid(), label: habitName.trim() }] })); setHabitName(""); }}><input value={habitName} onChange={(event) => setHabitName(event.target.value)} placeholder="Novo hábito"/><button className="primary">+</button></form>
        </section>

        <section className="panel calendar-panel">
          <div className="calendar-top"><button onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}>‹</button><strong>{cursor.toLocaleDateString("pt-BR", { month: "long", year: "numeric" })}</strong><button onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}>›</button></div>
          <div className="weekdays">{["D","S","T","Q","Q","S","S"].map((item, index) => <span key={`${item}-${index}`}>{item}</span>)}</div>
          <div className="calendar-grid">{monthDays.map((date, index) => date ? <button key={localDateKey(date)} className={`${localDateKey(date) === selectedDate ? "selected" : ""} ${localDateKey(date) === today ? "today" : ""}`} onClick={() => setSelectedDate(localDateKey(date))}>{date.getDate()}</button> : <span key={`blank-${index}`}/>)}</div>
          <button className="text-button today-link" onClick={() => { setSelectedDate(today); setCursor(new Date()); }}>hoje</button>
        </section>

        <section className="panel sticky-panel">
          <form className="sticky-form" onSubmit={createSticky}><textarea maxLength={140} value={stickyText} onChange={(event) => setStickyText(event.target.value)} placeholder="Escrever lembrete"/><div className="sticky-controls"><input type="number" min="1" value={stickyDuration} onChange={(event) => setStickyDuration(Math.max(1, Number(event.target.value)))}/><select value={stickyUnit} onChange={(event) => setStickyUnit(event.target.value as typeof stickyUnit)}><option value="days">dias</option><option value="weeks">semanas</option><option value="months">meses</option></select><button className="primary">+</button></div></form>
          <div className="sticky-list">{activeStickies.map((note) => <article className="sticky-card" key={note.id}><p>{note.text}</p><footer><span>{remainingLabel(note.expiresAt)}</span><button aria-label="Excluir nota" onClick={() => setData((current) => ({ ...current, stickies: current.stickies.filter((item) => item.id !== note.id) }))}>×</button></footer></article>)}</div>
        </section>
      </div>


    </div>
  </main>;
}
