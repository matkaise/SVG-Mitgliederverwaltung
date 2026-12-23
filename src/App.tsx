import { createContext, type FormEvent, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';

type View = 'overview' | 'members' | 'contributions' | 'sepa' | 'letters' | 'reports' | 'changes' | 'settings';
type MemberInput = {
  memberNumber?: string; salutation?: string; title?: string; firstName: string; lastName: string;
  gender?: string; birthDate?: string; street?: string; postalCode?: string; city?: string; country?: string;
  phonePrivate?: string; phoneMobile?: string; phoneBusiness?: string; email?: string; website?: string;
  entryDate: string; exitDate?: string; exitReason?: string; department?: string; departmentEntryDate?: string;
  contributionType?: string; annualFeeCents: number; paymentFrequency?: string; paymentMethod?: string;
  accountHolder?: string; iban?: string; bic?: string; mandateReference?: string; mandateSignedAt?: string;
  sepaSequence?: string; functionName?: string; honors?: string; alternateAddress?: string; customFields?: string | Record<string, string>;
  notes?: string; privacyConsentAt?: string; imageConsent?: boolean; emailConsent?: boolean;
};
type Member = MemberInput & { id: string; memberNumber: string; updatedAt?: string };
type ContributionType = { code: string; name: string; annualFeeCents: number; minAge: number | null; maxAge: number | null; activeMembers: number; membersWithDifferentFee: number; annualTotalCents: number };
type Change = { id: number; at: string; actor: string; action: string; summary: string; undoes: number | null; undoneBy: number | null; undoable: boolean };
type Sum = { count: number; cents: number };
type Run = { id: string; year: number; collectionDate: string; source: string; exportedAt: string | null; total: Sum; sepa: Sum; other: Sum; paid: Sum; open: Sum; returned: Sum; waived: Sum; sepaFileAvailable: boolean };
type RunItem = { memberId: string; memberNumber: string; name: string; amountCents: number; paymentMethod: string; status: string; note: string | null };
type RunPreview = { year: number; sepa: Sum; other: Sum; alreadyCharged: number; leaving: { name: string }[]; incompleteMembers: { name: string }[]; missingClubSettings: string[]; ready: boolean; confirmation?: string };
const paymentStatus: Record<string, string> = { open: 'Offen', paid: 'Bezahlt', returned: 'Rücklastschrift', waived: 'Erlassen' };
type Gender = { total: number; m: number; w: number; d: number; unknown: number };
type Statistics = { date: string; members: Gender; averageAge: number | null; ageGroups: (Gender & { from: number | null; to: number | null })[]; contributionTypes: (Gender & { name: string })[]; development: { year: number; members: number; joined: number; left: number }[] };
type Occasion = { id: string; memberNumber: string; name: string; date: string };
type Anniversaries = { year: number; membership: (Occasion & { years: number; honored: boolean })[]; birthdays: (Occasion & { age: number })[] };
type Template = { id: string; name: string; subject: string; body: string };
type Letter = { id: string; title: string; letterDate: string; subject: string; recipients: number; printPath: string };
type LetterDraft = { templateId?: string; members: string[]; letterDate?: string };
type Settings = Record<string, string>;
type SaveMember = (input: Partial<MemberInput>, id?: string, expectedUpdatedAt?: string) => Promise<Member>;
type MemberStatus = 'Aktiv' | 'Ausgetreten' | 'Prüfen';

const ContributionTypes = createContext<ContributionType[]>([]);
const viewTitles: Record<View, string> = {
  overview: 'Übersicht', members: 'Mitglieder', contributions: 'Beiträge',
  sepa: 'Beitragsläufe', letters: 'Briefe', reports: 'Auswertungen', changes: 'Protokoll', settings: 'Einstellungen',
};
const pageSize = 25;

export default function App() {
  const [view, setView] = useState<View>('members');
  const [members, setMembers] = useState<Member[]>([]);
  const [settings, setSettings] = useState<Settings>({});
  const [types, setTypes] = useState<ContributionType[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<LetterDraft>({ members: [] });
  const reload = useCallback(async () => {
    try {
      const [bestand, arten] = await Promise.all([
        request<{ members: Member[] }>('GET', '/api/members'),
        request<{ contributionTypes: ContributionType[] }>('GET', '/api/contribution-types'),
      ]);
      setMembers(bestand.members); setTypes(arten.contributionTypes); setError('');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Bestand konnte nicht geladen werden.'); }
    finally { setLoading(false); }
  }, []);
  const reloadSettings = useCallback(async () => {
    try {
      const response = await fetch('/api/settings');
      const data = (await response.json()) as { settings?: Settings };
      setSettings(data.settings || {});
    } catch { /* Einstellungen sind für den Bestand nicht zwingend */ }
  }, []);
  useEffect(() => {
    void reload(); void reloadSettings();
    // Agenten ändern den Bestand auch, während die Seite offen ist.
    const refresh = () => { void reload(); };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [reload, reloadSettings]);
  async function saveMember(input: Partial<MemberInput>, id?: string, expectedUpdatedAt?: string) {
    const { member } = await request<{ member: Member }>(id ? 'PUT' : 'POST', id ? `/api/members/${encodeURIComponent(id)}` : '/api/members', { ...input, expectedUpdatedAt });
    await reload();
    setNotice(`${member.firstName} ${member.lastName} wurde gespeichert.`); setError(''); setView('members');
    return member;
  }
  async function deleteMember(member: Member) {
    await request('DELETE', `/api/members/${encodeURIComponent(member.id)}`);
    await reload(); setNotice(`${member.firstName} ${member.lastName} wurde gelöscht. Wiederherstellen über das Protokoll.`); setError('');
  }
  function search(value: string) { setQuery(value); if (value && view !== 'members') setView('members'); }
  return <ContributionTypes.Provider value={types}><div className="grid min-h-screen bg-[var(--canvas)] text-[var(--ink)] lg:grid-cols-[246px_minmax(0,1fr)]">
    <Sidebar view={view} setView={setView} members={members} clubName={settings.clubName} />
    <main className="flex min-w-0 flex-col">
      <Topbar view={view} query={query} onQuery={search} onNew={() => setView('members')} onSave={saveMember} />
      <div className="w-full max-w-[1320px] px-5 pb-14 pt-6 md:px-7">
        <MobileNav view={view} setView={setView} />
        {(notice || error) && <Notice error={error}>{error || notice}</Notice>}
        {view === 'overview' && <Overview members={members} setView={setView} />}
        {view === 'members' && <MembersView members={members} loading={loading} query={query} onSave={saveMember} onDelete={deleteMember} />}
        {view === 'contributions' && <ContributionsView onSaved={reload} />}
        {view === 'sepa' && <RunsView onOpenSettings={() => setView('settings')} />}
        {view === 'letters' && <LettersView members={members} draft={draft} />}
        {view === 'reports' && <ReportsView onLetters={(next) => { setDraft(next); setView('letters'); }} onChanged={reload} />}
        {view === 'changes' && <ChangesView onChanged={reload} />}
        {view === 'settings' && <SettingsView settings={settings} onSaved={reloadSettings} />}
      </div>
    </main>
  </div></ContributionTypes.Provider>;
}

function Sidebar({ view, setView, members, clubName }: { view: View; setView: (view: View) => void; members: Member[]; clubName?: string }) {
  const active = members.filter((member) => !hasLeft(member));
  const withMandate = active.filter(usesSepa).length;
  const share = active.length ? Math.round((withMandate / active.length) * 100) : 0;
  const items: Array<[View, string]> = [
    ['overview', ''], ['members', String(members.length)], ['contributions', ''],
    ['sepa', String(active.filter(usesSepa).length)], ['letters', ''], ['reports', ''], ['changes', ''], ['settings', ''],
  ];
  return <aside className="sticky top-0 hidden h-screen flex-col bg-[var(--shell)] px-3.5 pb-3.5 pt-[18px] text-[var(--shell-fg)] lg:flex">
    <div className="flex items-center gap-[11px] px-2 pb-[18px] pt-1">
      <span className="grid size-[34px] flex-none place-items-center rounded-[10px] bg-[var(--red)] text-[11px] font-bold tracking-[0.04em] text-white shadow-[0_4px_12px_rgba(200,16,46,.35)]">SVG</span>
      <div className="min-w-0">
        <p className="truncate text-[13.5px] font-semibold -tracking-[0.01em]">{clubName || 'Vereinsverwaltung'}</p>
        <p className="mt-px text-[11px] text-[var(--shell-faint)]">Mitgliederverwaltung</p>
      </div>
    </div>
    <nav className="flex flex-col gap-0.5" aria-label="Hauptnavigation">
      {items.map(([key, badge]) => {
        const on = view === key;
        return <button key={key} onClick={() => setView(key)} aria-current={on ? 'page' : undefined}
          className={`flex w-full items-center gap-2.5 rounded-[10px] px-[11px] py-[9px] text-left text-[13.5px] transition ${on ? 'bg-[var(--shell-fg)] font-semibold text-[var(--shell)]' : 'font-medium text-[var(--shell-nav)] hover:bg-white/10 hover:text-white'}`}>
          <span className={`size-1.5 flex-none rounded-[2px] ${on ? 'bg-[var(--red)]' : 'bg-white/30'}`} />
          <span className="min-w-0 flex-1 truncate">{viewTitles[key]}</span>
          {badge && <span className={`font-mono text-[10.5px] ${on ? 'text-[var(--muted-ink)]' : 'text-[var(--shell-badge)]'}`}>{badge}</span>}
        </button>;
      })}
    </nav>
    <div className="mt-[22px] rounded-xl bg-white/7 px-3.5 py-[13px]">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] uppercase tracking-[0.14em] text-[var(--shell-muted)]">SEPA-Abdeckung</p>
        <span className="font-mono text-[11px] text-[var(--shell-fg)]">{share} %</span>
      </div>
      <div className="mt-[9px] h-[5px] overflow-hidden rounded-full bg-white/15">
        <div className="h-[5px] rounded-full bg-[var(--red)] transition-[width] duration-500" style={{ width: `${share}%` }} />
      </div>
      <p className="mt-[9px] text-[11.5px] leading-[1.4] text-[var(--shell-muted)]">{withMandate} von {active.length} aktiven Mitgliedern mit Mandat</p>
    </div>
    <div className="mt-auto flex items-center gap-2.5 border-t border-white/12 pt-3.5">
      <span className="grid size-8 flex-none place-items-center rounded-full bg-[var(--red)] text-[11px] font-semibold text-white">GV</span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[12.5px] font-medium">Vereinsverwaltung</p>
        <p className="mt-px truncate text-[11px] text-[var(--shell-faint)]">Im Heimnetz</p>
      </div>
      <span className="size-[7px] flex-none rounded-full bg-[var(--ok-dot)]" />
    </div>
  </aside>;
}

function Topbar({ view, query, onQuery, onNew, onSave }: { view: View; query: string; onQuery: (value: string) => void; onNew: () => void; onSave: SaveMember }) {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); field.current?.focus(); }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return <div className="sticky top-0 z-30 flex flex-wrap items-center gap-3.5 border-b border-[var(--line)] bg-[var(--canvas)]/90 px-5 py-3 backdrop-blur-[10px] md:px-7">
    <p className="text-[12.5px] text-[var(--muted-ink)]">Verein <span className="text-[var(--shell-muted)]">/</span> <span className="font-medium text-[var(--ink)]">{viewTitles[view]}</span></p>
    <div className="flex h-[34px] min-w-[170px] max-w-[420px] flex-1 items-center gap-2 rounded-[10px] bg-white px-2.5 shadow-[0_1px_2px_rgba(23,21,15,.07),var(--shadow-hair)]">
      <span className="text-[12px] text-[var(--faint-ink)]">Suchen</span>
      <input ref={field} value={query} onChange={(event) => onQuery(event.target.value)} aria-label="Mitglieder suchen"
        placeholder="Mitglied, Nummer, IBAN …" className="h-8 min-w-0 flex-1 border-0 bg-transparent text-[13px] outline-none" />
      <span className="rounded-[5px] bg-[var(--canvas)] px-[5px] py-0.5 font-mono text-[10px] text-[var(--muted-ink)]">⌘K</span>
    </div>
    <MemberDialog onNew={onNew} onSave={onSave} trigger={<button className="h-[34px] rounded-[9px] bg-[var(--red)] px-3.5 text-[13px] font-semibold text-white shadow-[var(--shadow-red)] transition hover:bg-[var(--red-dark)] active:translate-y-px">Neues Mitglied</button>} />
  </div>;
}

function MobileNav({ view, setView }: { view: View; setView: (view: View) => void }) {
  return <div className="mb-5 flex gap-1.5 overflow-x-auto rounded-[10px] bg-white p-[3px] shadow-[0_1px_2px_rgba(23,21,15,.06),var(--shadow-hair)] lg:hidden">
    {(Object.keys(viewTitles) as View[]).map((key) => <button key={key} onClick={() => setView(key)}
      className={`h-7 whitespace-nowrap rounded-lg px-3 text-[12.5px] transition ${view === key ? 'bg-[var(--shell)] font-semibold text-white shadow-[0_2px_6px_rgba(23,21,15,.22)]' : 'font-medium text-[var(--muted-ink)]'}`}>{viewTitles[key]}</button>)}
  </div>;
}

function Overview({ members, setView }: { members: Member[]; setView: (view: View) => void }) {
  const active = members.filter((member) => !hasLeft(member));
  const mandates = active.filter(usesSepa);
  const target = active.reduce((sum, member) => sum + member.annualFeeCents, 0);
  const history = yearHistory(members);
  const counts = history.map((point) => point.count);
  const missingMandateDate = active.filter((member) => member.paymentMethod === 's' && !member.mandateSignedAt).length;
  const leaving = members.filter((member) => member.exitDate && new Date(member.exitDate) >= new Date()).length;
  const tasks = [
    missingMandateDate > 0 && { tag: pad(missingMandateDate), chipBg: 'var(--warn-bg)', chipFg: 'var(--warn-fg)', title: `${missingMandateDate} Mandate ohne Unterschriftsdatum`, detail: 'Ohne Datum bricht der Lastschriftlauf ab.', action: 'Öffnen', go: () => setView('members') },
    leaving > 0 && { tag: pad(leaving), chipBg: 'var(--info-bg)', chipFg: 'var(--info-fg)', title: `${leaving} Austritte vorgemerkt`, detail: 'Das Beitragssoll sinkt dadurch im Folgejahr.', action: 'Ansehen', go: () => setView('members') },
  ].filter(Boolean) as Array<{ tag: string; chipBg: string; chipFg: string; title: string; detail: string; action: string; go: () => void }>;
  const moments = upcomingMoments(members);
  const kpis = [
    { label: 'Mitglieder', value: String(members.length), delta: `${active.length} aktiv`, ok: true, spark: spark(counts, 'var(--shell)') },
    { label: 'SEPA-Mandate', value: String(mandates.length), delta: active.length - mandates.length ? `${active.length - mandates.length} ohne` : 'vollständig', ok: mandates.length === active.length, spark: spark(counts, 'var(--shell)') },
    { label: 'Jahressoll', value: amount(target), delta: 'EUR aktiv', ok: true, spark: spark(history.map((point) => point.target || 1), 'var(--shell)') },
  ];
  return <div className="animate-fade-up">
    <div className="flex flex-wrap items-end justify-between gap-5">
      <div>
        <p className="text-[11.5px] uppercase tracking-[0.14em] text-[var(--muted-ink)]">{today()}</p>
        <h1 className="mt-2 text-[30px] font-semibold -tracking-[0.03em]">Vereinsbestand</h1>
        <p className="mt-1.5 text-[14px] text-[var(--muted-ink)]">{tasks.length ? `${tasks.length} Vorgänge warten auf deine Freigabe.` : 'Keine offenen Vorgänge — der Bestand läuft rund.'}</p>
      </div>
      <button onClick={() => setView('sepa')} className="h-9 rounded-[9px] bg-[var(--shell)] px-3.5 text-[13px] font-medium text-white shadow-[var(--shadow-ink)] transition hover:bg-[var(--shell-hover)]">Beitragslauf starten</button>
    </div>

    <div className="mt-[22px] grid grid-cols-[repeat(auto-fit,minmax(190px,1fr))] gap-3.5">
      {kpis.map((kpi) => <div key={kpi.label} className="animate-fade-up rounded-[14px] bg-white px-4 pb-3.5 pt-[15px] shadow-[var(--shadow-card)]">
        <div className="flex items-center justify-between gap-2.5">
          <p className="text-[11.5px] font-medium text-[var(--muted-ink)]">{kpi.label}</p>
          <span className="whitespace-nowrap rounded-full px-[7px] py-[3px] text-[10.5px] font-semibold" style={{ background: kpi.ok ? 'var(--ok-bg)' : 'var(--red-soft)', color: kpi.ok ? 'var(--ok-fg)' : 'var(--red-dark)' }}>{kpi.delta}</span>
        </div>
        <p className="mt-[11px] whitespace-nowrap text-[29px] font-semibold leading-none -tracking-[0.03em] tabular-nums">{kpi.value}</p>
        <div className="mt-3 flex h-7 items-end gap-[3px]">
          {kpi.spark.map((bar, index) => <div key={index} className="animate-grow flex-1 rounded-[2px]" style={{ height: bar.h, background: bar.fill }} />)}
        </div>
      </div>)}
    </div>

    <div className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(300px,1fr))] gap-4">
      <section className="rounded-[14px] bg-white p-[18px] pb-3.5 shadow-[var(--shadow-card)]">
        <div className="flex items-baseline justify-between gap-2.5">
          <h2 className="text-[14.5px] font-semibold -tracking-[0.01em]">Mitgliederentwicklung</h2>
          <span className="font-mono text-[11px] text-[var(--muted-ink)]">{history[0]?.year} – {history[history.length - 1]?.year}</span>
        </div>
        <div className="mt-4 grid h-[132px] grid-cols-8 items-end gap-2">
          {history.map((point, index) => <div key={point.year} className="flex h-full flex-col justify-end gap-1.5">
            <span className="text-center font-mono text-[10.5px] text-[var(--muted-ink)]">{point.count}</span>
            <div className="animate-grow rounded-[5px_5px_2px_2px]" style={{ height: barHeight(point.count, counts), background: index === history.length - 1 ? 'var(--red)' : 'var(--line-bar)', animationDelay: `${index * 45}ms` }} />
          </div>)}
        </div>
        <div className="mt-2.5 grid grid-cols-8 gap-2 border-t border-[var(--line-soft)] pt-2">
          {history.map((point) => <span key={point.year} className="text-center font-mono text-[10px] text-[var(--muted-ink)]">{point.year}</span>)}
        </div>
      </section>

      <section className="rounded-[14px] bg-white p-[18px] shadow-[var(--shadow-card)]">
        <div className="flex items-baseline justify-between gap-2.5">
          <h2 className="text-[14.5px] font-semibold -tracking-[0.01em]">Offene Vorgänge</h2>
          <span className="text-[11px] text-[var(--muted-ink)]">{tasks.length} offen</span>
        </div>
        <div className="mt-3.5 flex flex-col gap-[9px]">
          {tasks.length ? tasks.map((task) => <div key={task.title} className="flex items-start gap-[11px] rounded-[11px] bg-[var(--surface)] px-3 py-[11px] shadow-[0_0_0_1px_var(--line-soft)]">
            <span className="grid size-6 flex-none place-items-center rounded-[7px] font-mono text-[10px] font-semibold" style={{ background: task.chipBg, color: task.chipFg }}>{task.tag}</span>
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium">{task.title}</p>
              <p className="mt-0.5 text-pretty text-[12px] text-[var(--muted-ink)]">{task.detail}</p>
            </div>
            <button onClick={task.go} className="whitespace-nowrap rounded-[7px] bg-white px-[9px] py-[5px] text-[11.5px] font-medium shadow-[var(--shadow-hair)] transition hover:bg-[var(--shell)] hover:text-white">{task.action}</button>
          </div>) : <p className="rounded-[11px] bg-[var(--surface)] px-3 py-4 text-[12.5px] text-[var(--muted-ink)] shadow-[0_0_0_1px_var(--line-soft)]">Nichts zu tun — alle Mandate und Austritte sind aktuell.</p>}
        </div>
      </section>
    </div>

    {moments.length > 0 && <section className="mt-4 rounded-[14px] bg-white p-[18px] shadow-[var(--shadow-card)]">
      <div className="flex items-baseline justify-between gap-2.5">
        <h2 className="text-[14.5px] font-semibold -tracking-[0.01em]">Diesen Monat im Verein</h2>
        <span className="font-mono text-[11px] text-[var(--muted-ink)]">{monthLabel()}</span>
      </div>
      <div className="mt-3.5 grid grid-cols-[repeat(auto-fit,minmax(215px,1fr))] gap-3">
        {moments.map((moment) => <div key={moment.key} className="rounded-xl px-[15px] py-3.5" style={{ background: moment.highlight ? 'var(--red-soft)' : 'var(--surface)', boxShadow: `0 0 0 1px ${moment.highlight ? 'var(--red-ring)' : 'var(--line-warm)'}` }}>
          <div className="flex items-center gap-[9px]">
            <span className="grid size-[26px] place-items-center rounded-full font-mono text-[10.5px] font-semibold" style={{ background: moment.highlight ? 'var(--red)' : '#fff', color: moment.highlight ? '#fff' : 'var(--red)' }}>{moment.tag}</span>
            <p className="text-[11px] uppercase tracking-[0.1em] text-[var(--muted-ink)]">{moment.kind}</p>
          </div>
          <p className="mt-[11px] text-[15.5px] font-semibold -tracking-[0.015em]">{moment.name}</p>
          <p className="mt-0.5 text-pretty text-[12.5px] text-[var(--muted-ink)]">{moment.detail}</p>
          <p className="mt-[11px] font-mono text-[11px] text-[var(--muted-ink)]">{moment.date}</p>
        </div>)}
      </div>
    </section>}
  </div>;
}

function MembersView({ members, loading, query, onSave, onDelete }: { members: Member[]; loading: boolean; query: string; onSave: SaveMember; onDelete: (member: Member) => Promise<void> }) {
  const [filter, setFilter] = useState<'Alle' | 'Aktiv' | 'SEPA'>('Alle');
  const [page, setPage] = useState(1);
  const filtered = useMemo(() => members.filter((member) => {
    const hit = `${member.firstName} ${member.lastName} ${member.memberNumber} ${member.email || ''} ${member.iban || ''}`.toLowerCase().includes(query.toLowerCase());
    const match = filter === 'Alle' || (filter === 'Aktiv' && !hasLeft(member)) || (filter === 'SEPA' && usesSepa(member));
    return hit && match;
  }), [members, query, filter]);
  useEffect(() => { setPage(1); }, [query, filter]);
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const current = Math.min(page, pages);
  const visible = filtered.slice((current - 1) * pageSize, current * pageSize);
  const withMandate = members.filter(usesSepa).length;
  return <div className="animate-fade-up">
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-[24px] font-semibold -tracking-[0.025em]">Mitglieder</h1>
        <p className="mt-[5px] text-[13.5px] text-[var(--muted-ink)]">{members.length} Datensätze · {withMandate} mit SEPA-Mandat</p>
      </div>
      <div className="flex gap-1.5 rounded-[10px] bg-white p-[3px] shadow-[0_1px_2px_rgba(23,21,15,.06),var(--shadow-hair)]">
        {(['Alle', 'Aktiv', 'SEPA'] as const).map((chip) => <button key={chip} onClick={() => setFilter(chip)}
          className={`h-7 rounded-lg px-3 text-[12.5px] transition ${filter === chip ? 'bg-[var(--shell)] font-semibold text-white shadow-[0_2px_6px_rgba(23,21,15,.22)]' : 'font-medium text-[var(--muted-ink)]'}`}>{chip}</button>)}
      </div>
    </div>

    <div className="mt-[18px] overflow-hidden rounded-[14px] bg-white shadow-[var(--shadow-card)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line-soft)] px-4 py-3">
        <p className="text-[12.5px] text-[var(--muted-ink)]">{filtered.length} von {members.length} Mitgliedern{query && ' · gefiltert'}</p>
        <button onClick={() => exportCsv(filtered)} disabled={!filtered.length}
          className="h-[30px] rounded-lg bg-[var(--surface)] px-[11px] text-[12px] shadow-[var(--shadow-hair)] transition hover:bg-[var(--line-softer)] disabled:opacity-50">CSV</button>
      </div>
      {!loading && !filtered.length ? <div className="px-6 py-20 text-center">
        <h2 className="text-xl font-semibold">{members.length ? 'Keine Treffer' : 'Noch keine Mitglieder angelegt'}</h2>
        <p className="mx-auto mt-2 max-w-md text-pretty text-[13.5px] text-[var(--muted-ink)]">{members.length ? 'Passe Suche oder Filter an.' : 'Lege den ersten Datensatz an.'}</p>
      </div> : <>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[610px] table-fixed border-collapse">
            <thead><tr className="bg-[var(--surface)]">
              <th className="px-3.5 py-[9px] text-left text-[11px] font-semibold tracking-[0.04em] text-[var(--muted-ink)]">Mitglied</th>
              <th className="w-[118px] px-2 py-[9px] text-left text-[11px] font-semibold tracking-[0.04em] text-[var(--muted-ink)]">Mitgliedsnummer</th>
              <th className="w-[86px] px-2 py-[9px] text-left text-[11px] font-semibold tracking-[0.04em] text-[var(--muted-ink)]">Abteilung</th>
              <th className="w-[78px] px-2 py-[9px] text-left text-[11px] font-semibold tracking-[0.04em] text-[var(--muted-ink)]">Eintritt</th>
              <th className="w-[86px] px-2 py-[9px] text-right text-[11px] font-semibold tracking-[0.04em] text-[var(--muted-ink)]">Beitrag</th>
              <th className="w-[104px] py-[9px] pl-2 pr-3.5 text-left text-[11px] font-semibold tracking-[0.04em] text-[var(--muted-ink)]">Status</th>
            </tr></thead>
            <tbody>{visible.map((member) => {
              const state = memberStatus(member);
              const tone = statusTone(state);
              return <tr key={member.id} className="border-t border-[var(--line-softer)] transition-colors hover:bg-[var(--surface)]">
                <td className="overflow-hidden px-3.5 py-[9px]">
                  <MemberDialog member={member} onSave={onSave} onDelete={onDelete} trigger={<button className="flex w-full min-w-0 items-center gap-2.5 text-left">
                    <span className="grid size-[30px] flex-none place-items-center rounded-full text-[11px] font-semibold" style={{ background: state === 'Prüfen' ? 'var(--red-soft)' : 'var(--line-dim)', color: state === 'Prüfen' ? 'var(--red)' : 'var(--ink-2)' }}>{initials(member)}</span>
                    <span className="min-w-0 truncate text-[13.5px] font-medium">{member.firstName} {member.lastName}</span>
                  </button>} />
                </td>
                <td className="whitespace-nowrap px-2 py-[9px] font-mono text-[12.5px] tabular-nums text-[var(--ink-2)]">{member.memberNumber}</td>
                <td className="truncate px-2 py-[9px] text-[13px] text-[var(--ink-2)]">{member.department || '–'}</td>
                <td className="whitespace-nowrap px-2 py-[9px] text-[12.5px] tabular-nums text-[var(--ink-2)]">{dateDe(member.entryDate)}</td>
                <td className="whitespace-nowrap px-2 py-[9px] text-right text-[13px] font-medium tabular-nums">{euro(member.annualFeeCents)}</td>
                <td className="py-[9px] pl-2 pr-3.5">
                  <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-[9px] py-1 text-[11.5px] font-medium" style={{ background: tone.bg, color: tone.fg }}>
                    <span className="size-[5px] rounded-full" style={{ background: tone.fg }} />{state}
                  </span>
                </td>
              </tr>;
            })}</tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line-soft)] bg-[var(--surface)] px-4 py-[11px]">
          <p className="text-[12px] text-[var(--muted-ink)]">Seite {current} von {pages}</p>
          <div className="flex gap-1.5">
            <button onClick={() => setPage(current - 1)} disabled={current <= 1} className="h-7 rounded-[7px] bg-white px-2.5 text-[12px] shadow-[var(--shadow-hair)] transition enabled:hover:bg-[var(--shell)] enabled:hover:text-white disabled:text-[var(--faint-ink)]">Zurück</button>
            <button onClick={() => setPage(current + 1)} disabled={current >= pages} className="h-7 rounded-[7px] bg-white px-2.5 text-[12px] shadow-[var(--shadow-hair)] transition enabled:hover:bg-[var(--shell)] enabled:hover:text-white disabled:text-[var(--faint-ink)]">Weiter</button>
          </div>
        </div>
      </>}
    </div>
  </div>;
}

function MemberDialog({ member, onSave, onDelete, trigger, onNew }: { member?: Member; onSave?: SaveMember; onDelete?: (member: Member) => Promise<void>; trigger: React.ReactElement; onNew?: () => void }) {
  const [open, setOpen] = useState(false); const [saving, setSaving] = useState(false); const [error, setError] = useState('');
  // Stand beim Öffnen: Hat ein Agent das Mitglied inzwischen geändert, lehnt der Server das Speichern ab.
  const [openedAt, setOpenedAt] = useState<string>();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!onSave) return; setSaving(true); setError('');
    try { await onSave(memberInput(event.currentTarget), member?.id, openedAt); setOpen(false); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Speichern fehlgeschlagen.'); }
    finally { setSaving(false); }
  }
  async function remove() {
    if (!member || !onDelete || !window.confirm(`${member.firstName} ${member.lastName} aus dem Bestand löschen? Für Austritte stattdessen das Austrittsdatum eintragen.`)) return;
    setSaving(true); setError('');
    try { await onDelete(member); setOpen(false); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Löschen fehlgeschlagen.'); }
    finally { setSaving(false); }
  }
  const filled = completeness(member);
  return <Dialog open={open} onOpenChange={(next: boolean) => { setOpen(next); if (next) { setOpenedAt(member?.updatedAt); setError(''); onNew?.(); } }}>
    <DialogTrigger render={trigger} />
    <DialogContent showCloseButton={false} className="flex h-[calc(100vh-52px)] max-h-[calc(100vh-52px)] w-[min(980px,100%)] animate-sheet-in flex-col gap-0 overflow-hidden rounded-2xl p-0 shadow-[var(--shadow-sheet)] sm:max-w-[980px]">
      <form noValidate onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
        <div className="flex flex-wrap items-start justify-between gap-5 border-b border-[var(--line-soft)] px-[22px] py-[18px]">
          <div className="flex min-w-0 items-center gap-[13px]">
            <span className="grid size-11 flex-none place-items-center rounded-full bg-[var(--red-soft)] text-[15px] font-semibold text-[var(--red)]">{member ? initials(member) : 'NM'}</span>
            <div className="min-w-0">
              <h2 className="truncate text-[19px] font-semibold -tracking-[0.02em]">{member ? `${member.firstName} ${member.lastName}` : 'Neues Mitglied'}</h2>
              <p className="mt-0.5 truncate font-mono text-[12.5px] text-[var(--muted-ink)]">{member?.memberNumber || 'Nummer wird vergeben'} · Eintritt {member ? dateDe(member.entryDate) : '—'}</p>
            </div>
          </div>
          <div className="flex items-center gap-3.5">
            <div className="min-w-[132px]">
              <div className="flex justify-between gap-2 text-[11px] text-[var(--muted-ink)]"><span>Vollständigkeit</span><span className="font-mono">{filled} %</span></div>
              <div className="mt-[5px] h-[5px] overflow-hidden rounded-full bg-[var(--line-softer)]"><div className="h-[5px] rounded-full bg-[var(--ok-dot)]" style={{ width: `${filled}%` }} /></div>
            </div>
            <button type="button" onClick={() => setOpen(false)} aria-label="Schließen" className="size-8 rounded-[9px] bg-[var(--surface)] text-[15px] text-[var(--muted-ink)] shadow-[var(--shadow-hair)] transition hover:bg-[var(--shell)] hover:text-white">×</button>
          </div>
        </div>
        {error && <div className="border-b border-[var(--red-ring)] bg-[var(--red-soft)] px-[22px] py-3 text-[13px] font-medium text-[var(--red-dark)]">{error}</div>}
        <Tabs defaultValue="base" className="flex min-h-0 flex-1 flex-col gap-0">
          <TabsList className="flex h-auto w-full shrink-0 justify-start gap-1.5 overflow-x-auto rounded-none border-b border-[var(--line-soft)] bg-[var(--surface)] px-[22px] py-2.5">
            {[['base', 'Stammdaten'], ['contact', 'Kommunikation'], ['bank', 'Bank & SEPA'], ['fees', 'Abteilungen & Beiträge'], ['roles', 'Funktionen & Ehrungen'], ['postal', 'Postanschrift'], ['custom', 'Zusatzfelder'], ['privacy', 'Notizen & DSGVO']].map(([value, label]) =>
              <TabsTrigger key={value} value={value} className="h-[30px] flex-none whitespace-nowrap rounded-lg px-3 text-[12.5px] font-medium text-[var(--muted-ink)] transition hover:text-[var(--ink)] data-active:bg-white data-active:font-semibold data-active:text-[var(--ink)] data-active:shadow-[0_1px_3px_rgba(23,21,15,.12),var(--shadow-hair)]">{label}</TabsTrigger>)}
          </TabsList>
          <div className="min-h-0 flex-1 overflow-y-auto px-[22px] pb-7 pt-5">
            <EditorTab value="base"><Field label="Mitgliedsnummer" name="memberNumber" defaultValue={member?.memberNumber} /><Field label="Anrede" name="salutation" defaultValue={member?.salutation} /><Field label="Titel" name="title" defaultValue={member?.title} /><Field label="Vorname" name="firstName" defaultValue={member?.firstName} required /><Field label="Nachname" name="lastName" defaultValue={member?.lastName} required /><SelectField label="Geschlecht" name="gender" defaultValue={member ? member.gender || '' : ''} options={[['', 'Nicht angegeben'], ['m', 'Männlich'], ['w', 'Weiblich'], ['d', 'Divers']]} /><Field label="Geburtsdatum" name="birthDate" type="date" defaultValue={member?.birthDate} /><Field label="Eintritt" name="entryDate" type="date" defaultValue={member?.entryDate} required /><Field label="Austritt" name="exitDate" type="date" defaultValue={member?.exitDate} /><Field label="Austrittsgrund" name="exitReason" defaultValue={member?.exitReason} /><Field label="Straße" name="street" defaultValue={member?.street} wide /><Field label="PLZ" name="postalCode" defaultValue={member?.postalCode} /><Field label="Ort" name="city" defaultValue={member?.city} /><Field label="Land" name="country" defaultValue={member ? member.country || '' : 'DE'} /></EditorTab>
            <EditorTab value="contact"><Field label="E-Mail" name="email" type="email" defaultValue={member?.email} wide /><Field label="Telefon privat" name="phonePrivate" defaultValue={member?.phonePrivate} /><Field label="Mobil" name="phoneMobile" defaultValue={member?.phoneMobile} /><Field label="Telefon dienstlich" name="phoneBusiness" defaultValue={member?.phoneBusiness} /><Field label="Homepage" name="website" type="url" defaultValue={member?.website} wide /></EditorTab>
            <EditorTab value="bank"><SelectField label="Zahlart" name="paymentMethod" defaultValue={member ? member.paymentMethod || '' : 's'} options={[['s', 'SEPA-Lastschrift'], ['r', 'Rechnung'], ['b', 'Bar'], ['l', 'Lastschrift (Altbestand)']]} /><Field label="Kontoinhaber" name="accountHolder" defaultValue={member?.accountHolder} /><Field label="IBAN" name="iban" defaultValue={member?.iban} wide /><Field label="BIC" name="bic" defaultValue={member?.bic} /><Field label="Mandatsreferenz" placeholder="Wird die Mitgliedsnummer" name="mandateReference" defaultValue={member?.mandateReference} /><Field label="Mandat vom" name="mandateSignedAt" type="date" defaultValue={member?.mandateSignedAt} /><SelectField label="Sequenz" name="sepaSequence" defaultValue={member ? member.sepaSequence || '' : 'RCUR'} options={[['RCUR', 'Wiederkehrend (RCUR)'], ['FRST', 'Erstmalig (FRST)'], ['OOFF', 'Einmalig (OOFF)'], ['FNAL', 'Letztmalig (FNAL)']]} /></EditorTab>
            <EditorTab value="fees"><Field label="Abteilung" name="department" defaultValue={member ? member.department || '' : 'Fussball'} /><Field label="Abteilungseintritt" name="departmentEntryDate" type="date" defaultValue={member?.departmentEntryDate} /><FeeFields member={member} /><SelectField label="Zahlweise" name="paymentFrequency" defaultValue={member ? member.paymentFrequency || '' : 'j'} options={[['m', 'Monatlich'], ['v', 'Vierteljährlich'], ['h', 'Halbjährlich'], ['j', 'Jährlich'], ['s', 'Sonderzahlweise']]} /></EditorTab>
            <EditorTab value="roles"><Field label="Funktion" name="functionName" defaultValue={member?.functionName} wide /><Area label="Ehrungen" name="honors" defaultValue={member?.honors} placeholder="Ehrung, Datum und Bemerkung" /></EditorTab>
            <EditorTab value="postal"><Area label="Abweichende Postanschrift" name="alternateAddress" defaultValue={member?.alternateAddress} placeholder="Anrede, Name, Zusatz, Straße, PLZ, Ort, Land" /></EditorTab>
            <EditorTab value="custom"><Area label="Benutzerfelder 01–10" name="customFields" defaultValue={typeof member?.customFields === 'string' ? member.customFields : JSON.stringify(member?.customFields || {}, null, 2)} placeholder={'{\n  "Benutzerfeld_01": "…"\n}'} /></EditorTab>
            <EditorTab value="privacy"><Area label="Notizen und Bemerkungen" name="notes" defaultValue={member?.notes} /><Field label="DSGVO zugestimmt am" name="privacyConsentAt" type="date" defaultValue={member?.privacyConsentAt} /><Check label="E-Mail-Kommunikation erlaubt" name="emailConsent" defaultChecked={member?.emailConsent} /><Check label="Bildverwendung erlaubt" name="imageConsent" defaultChecked={member?.imageConsent} /></EditorTab>
          </div>
        </Tabs>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line-soft)] bg-[var(--surface)] px-[22px] py-3">
          <span className="text-[11.5px] text-[var(--muted-ink)]">{member?.updatedAt && `Zuletzt geändert ${dateDe(member.updatedAt.slice(0, 10))}`}</span>
          <div className="flex gap-2">
            {member && onDelete && <button type="button" onClick={remove} disabled={saving} className="h-[34px] rounded-[9px] px-3.5 text-[13px] text-[var(--red-dark)] transition hover:bg-[var(--red-soft)]">Löschen</button>}
            <button type="button" onClick={() => setOpen(false)} className="h-[34px] rounded-[9px] bg-white px-3.5 text-[13px] shadow-[var(--shadow-hair)] transition hover:bg-[var(--line-softer)]">Abbrechen</button>
            <button type="submit" disabled={saving} className="h-[34px] rounded-[9px] bg-[var(--red)] px-4 text-[13px] font-semibold text-white shadow-[0_3px_10px_rgba(200,16,46,.32)] transition hover:bg-[var(--red-dark)] disabled:opacity-60">{saving ? 'Wird gespeichert …' : 'Speichern'}</button>
          </div>
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}

function FeeFields({ member }: { member?: Member }) {
  const types = useContext(ContributionTypes);
  const [name, setName] = useState(member ? member.contributionType || '' : types[0]?.name || '');
  const [fee, setFee] = useState(String((member?.annualFeeCents ?? types[0]?.annualFeeCents ?? 0) / 100));
  const known = types.some((item) => item.name === name);
  return <>
    <div><Label htmlFor="contributionType" className={labelClass}>Beitragsart</Label>
      <NativeSelect id="contributionType" name="contributionType" value={name} className={fieldClass} onChange={(event) => {
        setName(event.target.value);
        const type = types.find((item) => item.name === event.target.value);
        if (type) setFee(String(type.annualFeeCents / 100));
      }}>
        {!known && <NativeSelectOption value={name}>{name || 'Nicht erfasst'}</NativeSelectOption>}
        {types.map((item) => <NativeSelectOption key={item.code} value={item.name}>{`${item.code} · ${item.name}`}</NativeSelectOption>)}
      </NativeSelect></div>
    <Field label="Jahresbeitrag (€)" name="annualFee" type="number" step="0.01" min="0" value={fee} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setFee(event.target.value)} />
  </>;
}

function ContributionsView({ onSaved }: { onSaved: () => Promise<void> }) {
  const types = useContext(ContributionTypes);
  const [message, setMessage] = useState('');
  const target = types.reduce((sum, item) => sum + item.annualTotalCents, 0);
  const active = types.reduce((sum, item) => sum + item.activeMembers, 0);
  async function saved(text: string) { await onSaved(); setMessage(text); }
  return <div className="animate-fade-up">
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-[24px] font-semibold -tracking-[0.025em]">Beiträge</h1>
        <p className="mt-[5px] text-[13.5px] text-[var(--muted-ink)]">Jahressoll {euro(target)} aus {active} aktiven Mitgliedern</p>
      </div>
      <TypeDialog onSaved={saved} trigger={<button className="h-9 rounded-[9px] bg-[var(--shell)] px-4 text-[13px] font-medium text-white shadow-[var(--shadow-ink)] transition hover:bg-[var(--shell-hover)]">Neue Beitragsart</button>} />
    </div>
    {message && <Notice>{message}</Notice>}
    <div className="mt-5 grid grid-cols-[repeat(auto-fit,minmax(255px,1fr))] gap-3.5">
      {types.map((tier, index) => {
        const share = target ? Math.round((tier.annualTotalCents / target) * 100) : 0;
        return <div key={tier.code} className="rounded-[14px] bg-white px-[17px] py-4 shadow-[var(--shadow-card)]">
          <div className="flex items-center justify-between gap-2.5">
            <span className="rounded-md bg-[var(--red-soft)] px-[7px] py-[3px] font-mono text-[11px] text-[var(--red)]">{tier.code}</span>
            <span className="whitespace-nowrap text-[12px] text-[var(--muted-ink)]">{tier.activeMembers} {tier.activeMembers === 1 ? 'Mitglied' : 'Mitglieder'}</span>
          </div>
          <p className="mt-[13px] text-pretty text-[14.5px] font-semibold -tracking-[0.01em]">{tier.name}</p>
          <p className="mt-[9px] whitespace-nowrap text-[23px] font-semibold -tracking-[0.025em] tabular-nums">{euro(tier.annualTotalCents)}</p>
          <p className="mt-0.5 text-[12px] text-[var(--muted-ink)]">{euro(tier.annualFeeCents)} je Mitglied und Jahr</p>
          <div className="mt-[13px] h-1.5 overflow-hidden rounded-full bg-[var(--line-softer)]"><div className="h-1.5 rounded-full" style={{ width: `${share}%`, background: index === 0 ? 'var(--shell)' : index === 2 ? 'var(--red)' : 'var(--shell-badge)' }} /></div>
          <div className="mt-2 flex items-end justify-between gap-3">
            <p className="text-[11.5px] text-[var(--muted-ink)]">{share} % des Jahressolls{tier.membersWithDifferentFee > 0 && <><br />{tier.membersWithDifferentFee} mit abweichendem Beitrag</>}</p>
            <TypeDialog type={tier} onSaved={saved} trigger={<button className="h-7 rounded-[7px] bg-white px-2.5 text-[12px] shadow-[var(--shadow-hair)] transition hover:bg-[var(--shell)] hover:text-white">Ändern</button>} />
          </div>
        </div>;
      })}
    </div>
  </div>;
}

function TypeDialog({ type, trigger, onSaved }: { type?: ContributionType; trigger: React.ReactElement; onSaved: (text: string) => Promise<void> }) {
  const [open, setOpen] = useState(false); const [error, setError] = useState(''); const [saving, setSaving] = useState(false);
  const [fee, setFee] = useState('');
  const cents = Math.round(Number(fee) * 100);
  const onStandard = type ? type.activeMembers - type.membersWithDifferentFee : 0;
  const feeChanged = Boolean(type) && fee !== '' && cents !== type!.annualFeeCents;
  async function run(work: () => Promise<string>) {
    setSaving(true); setError('');
    try { const text = await work(); setOpen(false); await onSaved(text); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Speichern fehlgeschlagen.'); }
    finally { setSaving(false); }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const data = new FormData(event.currentTarget);
    void run(async () => {
      if (fee === '') throw new Error('Der Jahresbeitrag fehlt.');
      const result = await request<{ membersAffected: number }>(type ? 'PUT' : 'POST', type ? `/api/contribution-types/${encodeURIComponent(type.code)}` : '/api/contribution-types', {
        name: formText(data, 'typeName'), annualFeeCents: cents, minAge: formText(data, 'minAge'), maxAge: formText(data, 'maxAge'), applyToMembers: data.has('applyToMembers'),
      });
      return `Beitragsart gespeichert.${result.membersAffected ? ` Mitglieder angepasst: ${result.membersAffected}.` : ''}`;
    });
  }
  return <Dialog open={open} onOpenChange={(next: boolean) => { setOpen(next); if (next) { setError(''); setFee(type ? String(type.annualFeeCents / 100) : ''); } }}>
    <DialogTrigger render={trigger} />
    <DialogContent showCloseButton={false} className="w-[min(480px,calc(100%-32px))] rounded-2xl p-5 shadow-[var(--shadow-sheet)] sm:max-w-[480px]">
      <form onSubmit={submit}>
        <h2 className="text-[19px] font-semibold -tracking-[0.02em]">{type ? 'Beitragsart ändern' : 'Neue Beitragsart'}</h2>
        {error && <Notice error={error}>{error}</Notice>}
        <div className="mt-4 grid grid-cols-2 gap-x-[18px] gap-y-3.5">
          <Field label="Bezeichnung" name="typeName" defaultValue={type?.name} wide required maxLength={70} />
          <Field label="Jahresbeitrag (€)" name="typeFee" type="number" step="0.01" min="0" wide required value={fee} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setFee(event.target.value)} />
          <Field label="Mindestalter" name="minAge" type="number" min="0" max="120" defaultValue={type?.minAge ?? ''} placeholder="Keines" />
          <Field label="Höchstalter" name="maxAge" type="number" min="0" max="120" defaultValue={type?.maxAge ?? ''} placeholder="Keines" />
          {feeChanged && onStandard > 0 && <div className="col-span-2">
            <Check label={`Auch für aktive Mitglieder übernehmen, die bisher ${euro(type!.annualFeeCents)} zahlen (${onStandard})`} name="applyToMembers" defaultChecked />
            {type!.membersWithDifferentFee > 0 && <p className="mt-2 text-[12px] text-[var(--muted-ink)]">Abweichende Einzelbeiträge ({type!.membersWithDifferentFee}) bleiben unverändert.</p>}
          </div>}
        </div>
        <div className="mt-5 flex justify-end gap-2">
          {type && type.activeMembers === 0 && <button type="button" disabled={saving} onClick={() => { if (window.confirm(`Beitragsart „${type.name}“ löschen?`)) void run(async () => { await request('DELETE', `/api/contribution-types/${encodeURIComponent(type.code)}`); return 'Beitragsart gelöscht.'; }); }} className="mr-auto h-[34px] rounded-[9px] px-3.5 text-[13px] text-[var(--red-dark)] transition hover:bg-[var(--red-soft)]">Löschen</button>}
          <button type="button" onClick={() => setOpen(false)} className="h-[34px] rounded-[9px] bg-white px-3.5 text-[13px] shadow-[var(--shadow-hair)] transition hover:bg-[var(--line-softer)]">Abbrechen</button>
          <button type="submit" disabled={saving} className="h-[34px] rounded-[9px] bg-[var(--red)] px-4 text-[13px] font-semibold text-white transition hover:bg-[var(--red-dark)] disabled:opacity-60">Speichern</button>
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}

function ChangesView({ onChanged }: { onChanged: () => Promise<void> }) {
  const [changes, setChanges] = useState<Change[]>([]); const [more, setMore] = useState(false); const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState(''); const [error, setError] = useState('');
  const load = useCallback(async (beforeId?: number) => {
    try {
      const data = await request<{ changes: Change[] }>('GET', `/api/changes${beforeId ? `?beforeId=${beforeId}` : ''}`);
      setChanges((current) => beforeId ? [...current, ...data.changes] : data.changes); setMore(data.changes.length === 50); setLoaded(true);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Das Protokoll konnte nicht geladen werden.'); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  async function undo(change: Change) {
    if (!window.confirm(`Rückgängig machen?\n\n${change.summary}`)) return;
    try { await request('POST', `/api/changes/${change.id}/undo`); setMessage('Änderung rückgängig gemacht.'); setError(''); await Promise.all([load(), onChanged()]); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Rückgängig fehlgeschlagen.'); }
  }
  return <div className="animate-fade-up">
    <h1 className="text-[24px] font-semibold -tracking-[0.025em]">Protokoll</h1>
    <p className="mt-[5px] text-[13.5px] text-[var(--muted-ink)]">Alle Änderungen aus der App und durch Agenten</p>
    {(message || error) && <Notice error={error}>{error || message}</Notice>}
    <div className="mt-5 overflow-hidden rounded-[14px] bg-white shadow-[var(--shadow-card)]">
      {loaded && !changes.length && <p className="px-6 py-16 text-center text-[13.5px] text-[var(--muted-ink)]">Noch keine Änderungen.</p>}
      {changes.map((change) => <div key={change.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-[var(--line-softer)] px-4 py-3 first:border-t-0">
        <span className={`rounded-md px-[7px] py-[3px] font-mono text-[11px] ${change.actor === 'agent' ? 'bg-[var(--red-soft)] text-[var(--red)]' : 'bg-[var(--line-dim)] text-[var(--ink-2)]'}`}>{change.actor === 'agent' ? 'Agent' : 'App'}</span>
        <div className="min-w-[200px] flex-1">
          <p className="break-words text-[13.5px]">{change.summary}</p>
          <p className="mt-0.5 text-[12px] text-[var(--muted-ink)]">{new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(change.at))}{change.undoneBy && ' · rückgängig gemacht'}</p>
        </div>
        {change.undoable && <button onClick={() => undo(change)} className="h-7 rounded-[7px] bg-white px-2.5 text-[12px] shadow-[var(--shadow-hair)] transition hover:bg-[var(--shell)] hover:text-white">Rückgängig</button>}
      </div>)}
      {more && <button onClick={() => load(changes[changes.length - 1].id)} className="w-full border-t border-[var(--line-soft)] bg-[var(--surface)] py-3 text-[12.5px]">Ältere anzeigen</button>}
    </div>
  </div>;
}

function RunsView({ onOpenSettings }: { onOpenSettings: () => void }) {
  const [runs, setRuns] = useState<Run[]>([]); const [loaded, setLoaded] = useState(false);
  const [selected, setSelected] = useState<string | null>(null); const [items, setItems] = useState<RunItem[]>([]);
  const [filter, setFilter] = useState<'all' | 'due'>('all'); const [find, setFind] = useState('');
  const [plan, setPlan] = useState({ year: String(new Date().getFullYear()), collectionDate: '' });
  const [preview, setPreview] = useState<RunPreview | null>(null);
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState(''); const [error, setError] = useState('');
  const run = runs.find((entry) => entry.id === selected);
  const load = useCallback(async (open?: string) => {
    const data = await request<{ runs: Run[] }>('GET', '/api/runs');
    setRuns(data.runs); setLoaded(true); setSelected((current) => open || current || data.runs[0]?.id || null);
  }, []);
  const fail = (reason: unknown) => { setMessage(''); setError(reason instanceof Error ? reason.message : 'Das hat nicht geklappt.'); };
  useEffect(() => { load().catch(fail); }, [load]);
  useEffect(() => {
    if (!selected) return;
    let current = true;
    request<{ items: RunItem[] }>('GET', `/api/runs/${encodeURIComponent(selected)}`).then((data) => { if (current) setItems(data.items); }).catch(fail);
    return () => { current = false; };
  }, [selected]);
  async function act(work: () => Promise<void>) { setBusy(true); setError(''); try { await work(); } catch (reason) { fail(reason); } finally { setBusy(false); } }
  const planBody = () => ({ year: Number(plan.year), collectionDate: plan.collectionDate });
  const check = (event: FormEvent) => { event.preventDefault(); void act(async () => { setMessage(''); setPreview(await request<RunPreview>('POST', '/api/runs', planBody())); }); };
  const create = () => act(async () => {
    const result = await request<{ run: Run }>('POST', '/api/runs', { ...planBody(), confirmation: preview?.confirmation });
    setPreview(null); await load(result.run.id); setFilter('all'); setMessage('Beitragslauf angelegt. Lade jetzt die SEPA-Datei herunter und reiche sie bei der Bank ein.');
  });
  const change = (patch: Partial<typeof plan>) => { setPlan({ ...plan, ...patch }); setPreview(null); };
  const file = () => act(async () => {
    const response = await fetch(`/api/runs/${encodeURIComponent(selected!)}/sepa`, { method: 'POST' });
    if (!response.ok) throw new Error(((await response.json()) as { error?: string }).error);
    download(await response.blob(), filename(response, 'SEPA.xml')); await load(); setMessage('SEPA-Datei heruntergeladen.');
  });
  const setStatus = (item: RunItem, status: string) => act(async () => {
    const data = await request<{ items: RunItem[] }>('POST', `/api/runs/${encodeURIComponent(selected!)}/payments`, { members: [item.memberId], status });
    setItems((current) => current.map((entry) => entry.memberId === item.memberId ? data.items[0] : entry)); await load(); setMessage(`${item.name}: ${paymentStatus[status]}`);
  });
  const shown = items.filter((item) => (filter === 'all' || ['open', 'returned'].includes(item.status)) && `${item.name} ${item.memberNumber}`.toLowerCase().includes(find.toLowerCase()));
  const dark = 'mt-1.5 h-9 w-full rounded-[9px] border-0 bg-white/10 px-[11px] text-[13.5px] text-[var(--shell-fg)] outline-none [color-scheme:dark] focus-visible:shadow-[0_0_0_3px_rgba(255,255,255,.25)]';
  return <div className="animate-fade-up">
    <h1 className="text-[24px] font-semibold -tracking-[0.025em]">Beitragsläufe</h1>
    <p className="mt-[5px] text-[13.5px] text-[var(--muted-ink)]">Jahresbeiträge einziehen und Zahlungen verfolgen. Jedes Mitglied wird pro Jahr nur einmal erfasst.</p>
    {(message || error) && <Notice error={error}>{error || message}</Notice>}
    <div className="mt-5 grid items-start gap-4 xl:grid-cols-[320px_minmax(0,1fr)]">
      <div className="flex flex-col gap-4">
        <form onSubmit={check} className="rounded-[14px] bg-[var(--shell)] p-5 text-[var(--shell-fg)] shadow-[0_14px_40px_rgba(23,21,15,.28)]">
          <p className="text-[11.5px] uppercase tracking-[0.14em] text-[var(--shell-muted)]">Neuer Lauf</p>
          <div className="mt-3.5 grid grid-cols-[96px_1fr] gap-3">
            <label className="text-[12px] text-[var(--shell-muted)]">Jahr<input type="number" required min={2000} max={2100} value={plan.year} onChange={(event) => change({ year: event.target.value })} className={dark} /></label>
            <label className="text-[12px] text-[var(--shell-muted)]">Einzugsdatum<input type="date" required value={plan.collectionDate} onChange={(event) => change({ collectionDate: event.target.value })} className={dark} /></label>
          </div>
          {!preview && <button disabled={busy} className="mt-4 h-10 w-full rounded-[10px] bg-white/15 text-[13.5px] font-semibold transition hover:bg-white/25 disabled:opacity-50">Vorschau anzeigen</button>}
          {preview && <div className="mt-4 text-[13px]" aria-live="polite">
            <p className="text-[30px] font-semibold leading-none -tracking-[0.03em] tabular-nums">{euro(preview.sepa.cents + preview.other.cents)}</p>
            <dl className="mt-3 grid grid-cols-[1fr_auto] gap-y-1.5 text-[var(--shell-muted)]">
              <dt>Lastschriften ({preview.sepa.count})</dt><dd className="tabular-nums">{euro(preview.sepa.cents)}</dd>
              <dt>Bar oder Rechnung ({preview.other.count})</dt><dd className="tabular-nums">{euro(preview.other.cents)}</dd>
              <dt>{preview.year} schon erfasst</dt><dd className="tabular-nums">{preview.alreadyCharged}</dd>
            </dl>
            {preview.sepa.count + preview.other.count === 0 && <p className="mt-3">Für {preview.year} sind schon alle Beiträge erfasst.</p>}
            {preview.leaving.length > 0 && <p className="mt-3">Austritt geplant, wird noch eingezogen: {preview.leaving.map((entry) => entry.name).join(', ')}</p>}
            {preview.incompleteMembers.length > 0 && <p className="mt-3">IBAN oder Mandat fehlt: {preview.incompleteMembers.map((entry) => entry.name).join(', ')}</p>}
            {preview.missingClubSettings.length > 0 && <p className="mt-3">Bankdaten des Vereins fehlen. <button type="button" onClick={onOpenSettings} className="underline">Einstellungen öffnen</button></p>}
            {preview.ready && <button type="button" onClick={create} disabled={busy} className="mt-4 h-10 w-full rounded-[10px] bg-[var(--red)] text-[13.5px] font-semibold text-white transition hover:bg-[var(--red-bright)] disabled:opacity-50">Beitragslauf {preview.year} anlegen</button>}
          </div>}
        </form>
        <div className="overflow-hidden rounded-[14px] bg-white shadow-[var(--shadow-card)]">
          {loaded && !runs.length && <p className="px-5 py-10 text-center text-[13.5px] text-[var(--muted-ink)]">Noch keine Beitragsläufe.</p>}
          {runs.map((entry) => <button key={entry.id} aria-pressed={entry.id === selected} onClick={() => setSelected(entry.id)} className="flex w-full items-center justify-between gap-3 border-t border-[var(--line-softer)] px-4 py-3 text-left transition first:border-t-0 hover:bg-[var(--surface)] aria-pressed:bg-[var(--line-dim)]">
            <span><span className="block text-[14px] font-semibold">{entry.year}</span><span className="text-[12px] text-[var(--muted-ink)]">{dateDe(entry.collectionDate)} · {entry.total.count} Beiträge</span></span>
            <span className="text-right"><span className="block text-[13.5px] tabular-nums">{euro(entry.total.cents)}</span>{entry.open.count + entry.returned.count > 0 && <span className="text-[12px] text-[var(--red-dark)]">{entry.open.count + entry.returned.count} offen</span>}</span>
          </button>)}
        </div>
      </div>
      {run && <section className="min-w-0 rounded-[14px] bg-white shadow-[var(--shadow-card)]">
        <div className="flex flex-wrap items-start justify-between gap-3 p-[18px]">
          <div>
            <h2 className="text-[17px] font-semibold">Beitrag {run.year}</h2>
            <p className="mt-1 text-[12.5px] text-[var(--muted-ink)]">{run.sepa.count} Lastschriften ({euro(run.sepa.cents)}), {run.other.count} andere ({euro(run.other.cents)}){run.source === 'spg' && ' · aus SPG übernommen'}</p>
          </div>
          {run.sepaFileAvailable && <div className="flex flex-wrap gap-2">
            <button disabled={busy} onClick={() => file()} className="h-8 rounded-[8px] bg-[var(--red)] px-3 text-[12.5px] font-medium text-white transition hover:bg-[var(--red-bright)] disabled:opacity-50">{run.exportedAt ? 'SEPA-Datei erneut laden' : 'SEPA-Datei laden'}</button>
          </div>}
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-[var(--line-soft)] px-[18px] py-3">
          {([['all', `Alle (${run.total.count})`], ['due', `Offen (${run.open.count + run.returned.count})`]] as const).map(([key, text]) => <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)} className="h-8 rounded-[8px] px-3 text-[12.5px] shadow-[var(--shadow-hair)] aria-pressed:bg-[var(--shell)] aria-pressed:text-white">{text}</button>)}
          <input aria-label="Im Beitragslauf suchen" placeholder="Name oder Nummer" value={find} onChange={(event) => setFind(event.target.value)} className="h-8 min-w-[150px] flex-1 rounded-[8px] bg-[var(--surface)] px-3 text-[13px] shadow-[var(--shadow-hair)] outline-none" />
        </div>
        <div className="max-h-[620px] overflow-y-auto">
          {!shown.length && <p className="border-t border-[var(--line-soft)] px-5 py-12 text-center text-[13.5px] text-[var(--muted-ink)]">{filter === 'due' && !find ? 'Alles bezahlt.' : 'Keine Treffer.'}</p>}
          {shown.map((item) => <div key={item.memberId} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-[var(--line-softer)] px-[18px] py-2.5">
            <div className="min-w-[160px] flex-1"><p className="text-[13.5px] font-medium">{item.name}</p><p className="text-[12px] text-[var(--muted-ink)]">{item.memberNumber} · {({ s: 'Lastschrift', b: 'Bar', r: 'Rechnung' } as Record<string, string>)[item.paymentMethod] || 'Andere'}{item.note && ` · ${item.note}`}</p></div>
            <span className="text-[13.5px] tabular-nums">{euro(item.amountCents)}</span>
            <select aria-label={`Zahlung von ${item.name}`} disabled={busy} value={item.status} onChange={(event) => setStatus(item, event.target.value)} className="h-8 rounded-[8px] px-2 text-[12.5px] shadow-[var(--shadow-hair)]" style={{ background: item.status === 'paid' ? 'var(--ok-bg)' : ['open', 'returned'].includes(item.status) ? 'var(--red-soft)' : 'var(--surface)' }}>
              {Object.entries(paymentStatus).filter(([key]) => key !== 'returned' || item.paymentMethod === 's').map(([key, text]) => <option key={key} value={key}>{text}</option>)}
            </select>
          </div>)}
        </div>
      </section>}
    </div>
  </div>;
}

const cardClass = 'min-w-0 rounded-[14px] bg-white p-[18px] shadow-[var(--shadow-card)]';
const smallButton = 'h-8 rounded-[8px] bg-white px-3 text-[12.5px] shadow-[var(--shadow-hair)] transition hover:bg-[var(--shell)] hover:text-white disabled:opacity-50';
const redButton = 'h-9 rounded-[9px] bg-[var(--red)] px-4 text-[13px] font-medium text-white transition hover:bg-[var(--red-dark)] disabled:opacity-50';
const inputClass = 'mt-1.5 h-9 w-full rounded-[9px] bg-[var(--surface)] px-[11px] text-[13.5px] shadow-[var(--shadow-hair)] outline-none focus-visible:shadow-[0_0_0_3px_rgba(200,16,46,.18)]';

function LettersView({ members, draft }: { members: Member[]; draft: LetterDraft }) {
  const [templates, setTemplates] = useState<Template[]>([]); const [letters, setLetters] = useState<Letter[]>([]);
  const [templateId, setTemplateId] = useState(''); const [subject, setSubject] = useState(''); const [body, setBody] = useState('');
  const [letterDate, setLetterDate] = useState(draft.letterDate || new Date().toLocaleDateString('sv-SE'));
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(draft.members)); const [find, setFind] = useState('');
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState(''); const [error, setError] = useState('');
  const [ready, setReady] = useState<Letter | null>(null);
  const fail = (reason: unknown) => { setMessage(''); setError(reason instanceof Error ? reason.message : 'Das hat nicht geklappt.'); };
  const load = useCallback(async () => {
    const [a, b] = await Promise.all([request<{ templates: Template[] }>('GET', '/api/letter-templates'), request<{ letters: Letter[] }>('GET', '/api/letters')]);
    setTemplates(a.templates); setLetters(b.letters);
    return a.templates;
  }, []);
  const apply = (template?: Template) => { setTemplateId(template?.id || ''); setSubject(template?.subject || ''); setBody(template?.body || '{{anrede}},\n\n'); };
  useEffect(() => { load().then((list) => apply(list.find((entry) => entry.id === draft.templateId))).catch(fail); }, [load, draft.templateId]);
  async function act(work: () => Promise<void>) { setBusy(true); setError(''); try { await work(); } catch (reason) { fail(reason); } finally { setBusy(false); } }
  const toggle = (id: string) => setChosen((current) => { const next = new Set(current); if (!next.delete(id)) next.add(id); return next; });
  const chooseDue = () => act(async () => {
    const { runs } = await request<{ runs: Run[] }>('GET', '/api/runs');
    const lists = await Promise.all(runs.filter((run) => run.open.count + run.returned.count > 0).map((run) => request<{ items: RunItem[] }>('GET', `/api/runs/${encodeURIComponent(run.id)}`)));
    const due = lists.flatMap((list) => list.items).filter((item) => ['open', 'returned'].includes(item.status)).map((item) => item.memberId);
    setChosen(new Set(due)); setMessage(due.length ? '' : 'Es sind keine Beiträge offen.');
  });
  const create = () => act(async () => {
    const result = await request<{ letter: Letter; withoutAddress: { name: string }[] }>('POST', '/api/letters', { templateId: templateId || undefined, subject, body, letterDate, members: [...chosen] });
    await load(); setReady(result.letter);
    setMessage(result.withoutAddress.length ? `Ohne vollständige Adresse: ${result.withoutAddress.map((entry) => entry.name).join(', ')}` : '');
  });
  const saveTemplate = () => act(async () => {
    const current = templates.find((entry) => entry.id === templateId);
    const name = current?.name || window.prompt('Name der neuen Vorlage')?.trim();
    if (!name) return;
    const { template } = await request<{ template: Template }>(current ? 'PUT' : 'POST', current ? `/api/letter-templates/${encodeURIComponent(current.id)}` : '/api/letter-templates', { name, subject, body });
    await load(); setTemplateId(template.id); setMessage(`Vorlage „${name}“ gespeichert.`);
  });
  const shown = members.filter((member) => (chosen.has(member.id) || !hasLeft(member) || find) && `${member.firstName} ${member.lastName} ${member.memberNumber}`.toLowerCase().includes(find.toLowerCase()))
    .sort((a, b) => Number(chosen.has(b.id)) - Number(chosen.has(a.id)) || a.lastName.localeCompare(b.lastName, 'de'));
  return <div className="animate-fade-up">
    <h1 className="text-[24px] font-semibold -tracking-[0.025em]">Briefe</h1>
    <p className="mt-[5px] text-[13.5px] text-[var(--muted-ink)]">Einzel- und Serienbriefe zum Drucken oder Speichern als PDF.</p>
    {(message || error) && <Notice error={error}>{error || message}</Notice>}
    {ready && <Notice>{ready.recipients} {ready.recipients === 1 ? 'Brief ist' : 'Briefe sind'} fertig. <a href={ready.printPath} target="_blank" rel="noreferrer" className="font-semibold underline">Druckansicht öffnen</a></Notice>}
    <div className="mt-5 grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
      <section className={cardClass}>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={labelClass}>Vorlage<select value={templateId} onChange={(event) => apply(templates.find((entry) => entry.id === event.target.value))} className={inputClass}><option value="">Eigener Text</option>{templates.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
          <label className={labelClass}>Briefdatum<input type="date" value={letterDate} onChange={(event) => setLetterDate(event.target.value)} className={inputClass} /></label>
        </div>
        <label className={`${labelClass} mt-3`}>Betreff<input value={subject} maxLength={200} onChange={(event) => setSubject(event.target.value)} className={inputClass} /></label>
        <label className={`${labelClass} mt-3`}>Text<textarea value={body} maxLength={10000} onChange={(event) => setBody(event.target.value)} className="mt-1.5 min-h-[260px] w-full rounded-[9px] bg-[var(--surface)] px-[11px] py-2.5 text-[13.5px] leading-relaxed shadow-[var(--shadow-hair)] outline-none focus-visible:shadow-[0_0_0_3px_rgba(200,16,46,.18)]" /></label>
        <p className="mt-2 text-pretty text-[12px] text-[var(--muted-ink)]">Platzhalter: {['anrede', 'vorname', 'nachname', 'mitgliedsnummer', 'eintritt', 'austritt', 'jahre', 'alter', 'beitragsart', 'beitrag', 'offen', 'verein', 'jahr', 'datum'].map((name) => `{{${name}}}`).join(' ')}. Adresse und Grußformel kommen automatisch dazu.</p>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line-soft)] pt-4">
          <button disabled={busy || !subject || !body} onClick={saveTemplate} className={smallButton}>{templateId ? 'Vorlage speichern' : 'Als Vorlage speichern'}</button>
          <button disabled={busy || !chosen.size || !subject || !body} onClick={create} className={redButton}>{chosen.size === 1 ? '1 Brief erstellen' : `${chosen.size} Briefe erstellen`}</button>
        </div>
      </section>
      <div className="flex flex-col gap-4">
        <section className={cardClass}>
          <h2 className="text-[14.5px] font-semibold">Empfänger ({chosen.size})</h2>
          <div className="mt-3 flex flex-wrap gap-1.5">
            <button className={smallButton} onClick={() => setChosen(new Set(members.filter((member) => !hasLeft(member)).map((member) => member.id)))}>Alle Aktiven</button>
            <button className={smallButton} disabled={busy} onClick={chooseDue}>Offene Beiträge</button>
            <button className={smallButton} onClick={() => setChosen(new Set())}>Keine</button>
          </div>
          <input aria-label="Empfänger suchen" placeholder="Name oder Nummer" value={find} onChange={(event) => setFind(event.target.value)} className={`${inputClass} mt-3`} />
          <div className="mt-2 max-h-[300px] overflow-y-auto">
            {shown.map((member) => <label key={member.id} className="flex cursor-pointer items-center gap-2.5 border-t border-[var(--line-softer)] py-2 text-[13px] first:border-t-0"><input type="checkbox" checked={chosen.has(member.id)} onChange={() => toggle(member.id)} className="size-4 accent-[var(--red)]" /><span className="min-w-0 flex-1 truncate">{member.lastName}, {member.firstName}</span>{hasLeft(member) && <span className="text-[11.5px] text-[var(--muted-ink)]">ausgetreten</span>}</label>)}
            {!shown.length && <p className="py-6 text-center text-[13px] text-[var(--muted-ink)]">Keine Treffer.</p>}
          </div>
        </section>
        {letters.length > 0 && <section className={cardClass}>
          <h2 className="text-[14.5px] font-semibold">Zuletzt erstellt</h2>
          {letters.slice(0, 10).map((entry) => <a key={entry.id} href={entry.printPath} target="_blank" rel="noreferrer" className="mt-2 flex justify-between gap-3 rounded-[9px] bg-[var(--surface)] px-3 py-2 text-[13px] shadow-[0_0_0_1px_var(--line-soft)] hover:underline"><span className="truncate">{entry.title}</span><span className="whitespace-nowrap text-[12px] text-[var(--muted-ink)]">{entry.recipients} · {dateDe(entry.letterDate)}</span></a>)}
        </section>}
      </div>
    </div>
  </div>;
}

function ReportsView({ onLetters, onChanged }: { onLetters: (draft: LetterDraft) => void; onChanged: () => Promise<void> }) {
  const now = new Date();
  // Im Dezember wird meist schon das nächste Jahr geplant.
  const [year, setYear] = useState(now.getFullYear() + (now.getMonth() === 11 ? 1 : 0)); const [day, setDay] = useState(now.toLocaleDateString('sv-SE'));
  const [stats, setStats] = useState<Statistics | null>(null); const [list, setList] = useState<Anniversaries | null>(null);
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const fail = (reason: unknown) => setError(reason instanceof Error ? reason.message : 'Das hat nicht geklappt.');
  const loadList = useCallback(async () => { setList(await request<Anniversaries>('GET', `/api/anniversaries?year=${year}`)); }, [year]);
  useEffect(() => { loadList().catch(fail); }, [loadList]);
  useEffect(() => { if (day) request<Statistics>('GET', `/api/statistics?date=${day}`).then(setStats).catch(fail); }, [day]);
  async function honor(entry: Anniversaries['membership'][number]) {
    setBusy(true); setError('');
    try { await request('POST', `/api/members/${encodeURIComponent(entry.id)}/honors`, { years: entry.years, year }); await Promise.all([loadList(), onChanged()]); } catch (reason) { fail(reason); } finally { setBusy(false); }
  }
  const age = (group: Statistics['ageGroups'][number]) => group.from === null ? 'Ohne Geburtsdatum' : group.to === null ? `ab ${group.from}` : `${group.from} bis ${group.to}`;
  const genderRows = (rows: (Gender & { label: string })[], head: string) => <ReportTable head={[head, 'Männlich', 'Weiblich', 'Divers', 'Offen', 'Gesamt']} rows={rows.map((row) => [row.label, row.m, row.w, row.d, row.unknown, row.total])} />;
  return <div className="animate-fade-up">
    <h1 className="text-[24px] font-semibold -tracking-[0.025em]">Auswertungen</h1>
    <p className="mt-[5px] text-[13.5px] text-[var(--muted-ink)]">Jubiläen, runde Geburtstage und Mitgliederstatistik.</p>
    {error && <Notice error={error}>{error}</Notice>}
    <div className="mt-5 flex items-center gap-2"><h2 className="mr-auto text-[17px] font-semibold">Jubiläen {year}</h2><button aria-label="Voriges Jahr" className={smallButton} onClick={() => setYear(year - 1)}>{year - 1}</button><button aria-label="Nächstes Jahr" className={smallButton} onClick={() => setYear(year + 1)}>{year + 1}</button></div>
    {list && <div className="mt-3 grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-2">
      <section className={cardClass}>
        <div className="flex items-center justify-between gap-3"><h3 className="text-[14.5px] font-semibold">Mitgliedschaft ({list.membership.length})</h3><button className={smallButton} disabled={!list.membership.length} onClick={() => onLetters({ templateId: 'anniversary', members: list.membership.map((entry) => entry.id), letterDate: letterDay(year) })}>Briefe</button></div>
        <div className="-mx-1 mt-3 max-h-[420px] overflow-y-auto px-1">{list.membership.map((entry) => <div key={entry.id} className="flex items-center gap-3 border-t border-[var(--line-softer)] py-2 first:border-t-0">
          <span className="w-7 text-[15px] font-semibold tabular-nums text-[var(--red)]">{entry.years}</span><span className="min-w-0 flex-1"><span className="block truncate text-[13.5px]">{entry.name}</span><span className="text-[12px] text-[var(--muted-ink)]">{dateDe(entry.date)}</span></span>
          {entry.honored ? <span className="text-[12.5px] text-[var(--ok-fg)]">Geehrt</span> : <button disabled={busy} className={smallButton} onClick={() => honor(entry)}>Als geehrt eintragen</button>}
        </div>)}{!list.membership.length && <p className="py-6 text-center text-[13px] text-[var(--muted-ink)]">Keine Jubiläen in {year}.</p>}</div>
      </section>
      <section className={cardClass}>
        <div className="flex items-center justify-between gap-3"><h3 className="text-[14.5px] font-semibold">Runde Geburtstage ({list.birthdays.length})</h3><button className={smallButton} disabled={!list.birthdays.length} onClick={() => onLetters({ templateId: 'birthday', members: list.birthdays.map((entry) => entry.id), letterDate: letterDay(year) })}>Briefe</button></div>
        <div className="-mx-1 mt-3 max-h-[420px] overflow-y-auto px-1">{list.birthdays.map((entry) => <div key={entry.id} className="flex items-center gap-3 border-t border-[var(--line-softer)] py-2 first:border-t-0"><span className="w-7 text-[15px] font-semibold tabular-nums text-[var(--red)]">{entry.age}</span><span className="min-w-0 flex-1 truncate text-[13.5px]">{entry.name}</span><span className="text-[12px] text-[var(--muted-ink)]">{dateDe(entry.date)}</span></div>)}{!list.birthdays.length && <p className="py-6 text-center text-[13px] text-[var(--muted-ink)]">Keine runden Geburtstage in {year}.</p>}</div>
      </section>
    </div>}
    <div className="mt-7 flex flex-wrap items-end gap-3"><h2 className="mr-auto text-[17px] font-semibold">Statistik</h2><label className={labelClass}>Stichtag<input type="date" value={day} onChange={(event) => setDay(event.target.value)} className={inputClass} /></label></div>
    {stats && <>
      <p className="mt-2 text-[13.5px]">{stats.members.total} Mitglieder{stats.averageAge !== null && `, Durchschnittsalter ${String(stats.averageAge).replace('.', ',')} Jahre`}</p>
      <div className="mt-3 grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-2">
        <section className={cardClass}><h3 className="mb-3 text-[14.5px] font-semibold">Alter nach Jahrgang</h3>{genderRows([...stats.ageGroups.filter((group) => group.from !== null || group.total).map((group) => ({ ...group, label: age(group) })), { ...stats.members, label: 'Gesamt' }], 'Alter')}</section>
        <section className={cardClass}><h3 className="mb-3 text-[14.5px] font-semibold">Entwicklung</h3><ReportTable head={['Jahr', 'Eintritte', 'Austritte', 'Mitglieder']} rows={[...stats.development].reverse().map((row) => [String(row.year), row.joined, row.left, row.members])} /></section>
        <section className={`${cardClass} lg:col-span-2`}><h3 className="mb-3 text-[14.5px] font-semibold">Beitragsarten heute</h3>{genderRows(stats.contributionTypes.map((row) => ({ ...row, label: row.name || 'Ohne' })), 'Beitragsart')}</section>
      </div>
    </>}
  </div>;
}
function letterDay(year: number) { const now = new Date(); return year === now.getFullYear() ? now.toLocaleDateString('sv-SE') : `${year}-01-02`; }
function ReportTable({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return <div className="overflow-x-auto"><table className="w-full text-[13px]"><thead><tr>{head.map((text, index) => <th key={text} className={`pb-2 text-[11.5px] font-medium text-[var(--muted-ink)] ${index ? 'pl-3 text-right' : 'text-left'}`}>{text}</th>)}</tr></thead>
    <tbody>{rows.map((row) => <tr key={row[0]} className="border-t border-[var(--line-softer)]">{row.map((value, index) => <td key={head[index]} className={`py-1.5 ${index ? 'pl-3 text-right tabular-nums' : 'whitespace-nowrap'}`}>{value}</td>)}</tr>)}</tbody></table></div>;
}

function SettingsView({ settings, onSaved }: { settings: Settings; onSaved: () => Promise<void> }) {
  const [message, setMessage] = useState(''); const [error, setError] = useState('');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const response = await fetch('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))) });
    const body = await response.json() as { error?: string };
    if (!response.ok) return setError(body.error || 'Speichern fehlgeschlagen.');
    await onSaved(); setMessage('Einstellungen gespeichert.'); setError('');
  }
  return <div className="max-w-[760px] animate-fade-up">
    <h1 className="text-[24px] font-semibold -tracking-[0.025em]">Einstellungen</h1>
    <p className="mt-[5px] text-[13.5px] text-[var(--muted-ink)]">Vereins- und Bankdaten für Beitragsläufe und Briefe.</p>
    {(message || error) && <Notice error={error}>{error || message}</Notice>}
    <form onSubmit={save} className="mt-5 rounded-[14px] bg-white p-5 shadow-[var(--shadow-card)]">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-x-[18px] gap-y-3.5">
        <Field label="Vereinsname" name="clubName" defaultValue={settings.clubName} wide required />
        <Field label="Gläubiger-ID" name="creditorId" defaultValue={settings.creditorId} />
        <Field label="Nachrichtenkürzel" name="sepaMessagePrefix" defaultValue={settings.sepaMessagePrefix || 'GUT-WEB'} />
        <Field label="Vereins-IBAN" name="iban" defaultValue={settings.iban} wide />
        <Field label="BIC" name="bic" defaultValue={settings.bic} />
        <Field label="Absenderadresse für Briefe" name="senderAddress" defaultValue={settings.senderAddress} placeholder="Straße 1, 12345 Ort" wide />
        <Area label="Grußformel für Briefe" name="letterSignature" defaultValue={settings.letterSignature} placeholder="Mit sportlichen Grüßen" />
      </div>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line-soft)] pt-[15px]">
        <p className="text-[11.5px] text-[var(--muted-ink)]">Geheimnisse bleiben in der Docker-Umgebung.</p>
        <button type="submit" className="h-9 rounded-[9px] bg-[var(--shell)] px-4 text-[13px] font-medium text-white shadow-[var(--shadow-ink)] transition hover:bg-[var(--shell-hover)]">Speichern</button>
      </div>
    </form>
  </div>;
}

const fieldClass = 'mt-1.5 h-9 w-full rounded-[9px] border-0 bg-[var(--surface)] px-[11px] text-[13.5px] shadow-[var(--shadow-hair)] outline-none focus-visible:bg-white focus-visible:shadow-[0_0_0_3px_rgba(200,16,46,.18)]';
const labelClass = 'block text-[11.5px] font-medium text-[var(--muted-ink)]';

function EditorTab({ value, children }: { value: string; children: React.ReactNode }) { return <TabsContent value={value} keepMounted><div className="grid min-h-[340px] grid-cols-[repeat(auto-fit,minmax(215px,1fr))] gap-x-[18px] gap-y-3.5 content-start">{children}</div></TabsContent>; }
function Field({ label, name, type = 'text', required = false, wide = false, ...props }: { label: string; name: string; type?: string; required?: boolean; wide?: boolean; [key: string]: unknown }) {
  const automaticMemberNumber = name === 'memberNumber';
  return <div className={wide ? 'sm:col-span-2' : ''}><Label htmlFor={name} className={labelClass}>{label}</Label><Input id={name} name={name} type={type} required={required} className={fieldClass} placeholder={automaticMemberNumber ? 'Wird automatisch vergeben' : 'Noch nicht erfasst'} {...props} readOnly={automaticMemberNumber} /></div>;
}
function SelectField({ label, name, options, defaultValue }: { label: string; name: string; options: string[][]; defaultValue?: string }) {
  const known = options.some(([value]) => value === (defaultValue || ''));
  return <div><Label htmlFor={name} className={labelClass}>{label}</Label><NativeSelect id={name} name={name} defaultValue={defaultValue} className={fieldClass}>{!known && <NativeSelectOption value={defaultValue || ''}>{defaultValue || 'Nicht erfasst'}</NativeSelectOption>}{options.map(([value, title]) => <NativeSelectOption key={value} value={value}>{title}</NativeSelectOption>)}</NativeSelect></div>;
}
function Area({ label, name, defaultValue, placeholder }: { label: string; name: string; defaultValue?: string; placeholder?: string }) {
  return <div className="sm:col-span-2 lg:col-span-3"><Label htmlFor={name} className={labelClass}>{label}</Label><Textarea id={name} name={name} defaultValue={defaultValue} placeholder={placeholder} className="mt-1.5 min-h-36 rounded-[9px] border-0 bg-[var(--surface)] px-[11px] py-2.5 text-[13.5px] shadow-[var(--shadow-hair)] outline-none focus-visible:bg-white focus-visible:shadow-[0_0_0_3px_rgba(200,16,46,.18)]" /></div>;
}
function Check({ label, name, defaultChecked }: { label: string; name: string; defaultChecked?: boolean }) {
  return <label className="flex items-center gap-3 self-start rounded-[11px] bg-[var(--surface)] px-3.5 py-3 text-[13px] shadow-[var(--shadow-hair)]"><input type="checkbox" name={name} defaultChecked={defaultChecked} className="size-4 accent-[var(--red)]" /><span>{label}</span></label>;
}
function Notice({ error, children }: { error?: string; children: React.ReactNode }) {
  return <div className="mt-5 rounded-[11px] px-3.5 py-3 text-[13px] font-medium" style={{ background: error ? 'var(--red-soft)' : 'var(--ok-bg)', color: error ? 'var(--red-dark)' : 'var(--ok-fg)', boxShadow: `0 0 0 1px ${error ? 'var(--red-ring)' : 'rgba(63,97,48,.18)'}` }}>{children}</div>;
}

function hasLeft(member: Member) { return Boolean(member.exitDate) && member.exitDate! <= new Date().toLocaleDateString('sv-SE'); }
function usesSepa(member: Member) { return member.paymentMethod === 's' && Boolean(member.iban); }
function memberStatus(member: Member): MemberStatus {
  if (hasLeft(member)) return 'Ausgetreten';
  if (member.paymentMethod === 's' && (!member.iban || !member.mandateSignedAt)) return 'Prüfen';
  return 'Aktiv';
}
function statusTone(status: MemberStatus) {
  if (status === 'Aktiv') return { fg: 'var(--ok-fg)', bg: 'var(--ok-bg)' };
  if (status === 'Prüfen') return { fg: 'var(--red-dark)', bg: 'var(--red-soft)' };
  return { fg: 'var(--muted-ink)', bg: 'var(--line-dim)' };
}
function yearHistory(members: Member[]) {
  const now = new Date().getFullYear();
  return Array.from({ length: 8 }, (_, index) => {
    const year = now - 7 + index;
    const end = new Date(`${year}-12-31T12:00:00Z`);
    const held = members.filter((member) => member.entryDate && new Date(member.entryDate) <= end && (!member.exitDate || new Date(member.exitDate) > end));
    return { year, count: held.length, target: held.reduce((sum, member) => sum + member.annualFeeCents, 0) };
  });
}
function spark(values: number[], accent: string) {
  const max = Math.max(1, ...values);
  return values.map((value, index) => ({ h: `${Math.round((value / max) * 26) + 2}px`, fill: index === values.length - 1 ? accent : 'var(--line-warm)' }));
}
// Nulllinie statt Min/Max: bei kleinen Beständen soll ein einzelner Ab- oder
// Zugang keinen dramatischen Ausschlag vortäuschen.
function barHeight(value: number, all: number[]) {
  const max = Math.max(1, ...all);
  return `${Math.round((value / max) * 84) + 18}px`;
}
function upcomingMoments(members: Member[]) {
  const now = new Date(); const month = now.getMonth();
  const inMonth = (value?: string) => Boolean(value) && new Date(`${value}T12:00:00Z`).getMonth() === month;
  const moments: Array<{ key: string; tag: string; kind: string; name: string; detail: string; date: string; highlight: boolean }> = [];
  for (const member of members) {
    if (hasLeft(member)) continue;
    const name = `${member.firstName} ${member.lastName}`;
    if (inMonth(member.entryDate)) {
      const years = now.getFullYear() - new Date(member.entryDate).getFullYear();
      if (years > 0 && years % 25 === 0) moments.push({ key: `j-${member.id}`, tag: String(years), kind: 'Jubiläum', name, detail: `${years} Jahre im Verein — eine Ehrung steht an.`, date: dateDe(member.entryDate), highlight: true });
    }
    if (member.birthDate && inMonth(member.birthDate)) {
      const age = now.getFullYear() - new Date(member.birthDate).getFullYear();
      if (age > 0 && age % 10 === 0) moments.push({ key: `b-${member.id}`, tag: String(age), kind: 'Geburtstag', name, detail: `Wird ${age} — ein runder Geburtstag.`, date: dateDe(member.birthDate), highlight: false });
    }
  }
  const joined = members.filter((member) => inMonth(member.entryDate) && new Date(member.entryDate).getFullYear() === now.getFullYear());
  if (joined.length) moments.push({ key: 'new', tag: pad(joined.length), kind: 'Neuzugänge', name: joined.length === 1 ? `${joined[0].firstName} ${joined[0].lastName}` : `${joined.length} neue Mitglieder`, detail: 'Aufnahme abgeschlossen, Beiträge werden fällig.', date: monthLabel(), highlight: false });
  return moments.slice(0, 3);
}
function completeness(member?: Member) {
  if (!member) return 0;
  const keys: Array<keyof Member> = ['salutation', 'birthDate', 'street', 'postalCode', 'city', 'email', 'phonePrivate', 'entryDate', 'department', 'contributionType', 'paymentMethod', 'iban', 'bic', 'mandateReference', 'mandateSignedAt', 'privacyConsentAt'];
  const filled = keys.filter((key) => Boolean(member[key])).length;
  return Math.round((filled / keys.length) * 100);
}
function exportCsv(members: Member[]) {
  const head = ['Mitgliedsnummer', 'Vorname', 'Nachname', 'Abteilung', 'Eintritt', 'Jahresbeitrag', 'Status', 'E-Mail', 'IBAN'];
  const rows = members.map((member) => [member.memberNumber, member.firstName, member.lastName, member.department || '', member.entryDate, (member.annualFeeCents / 100).toFixed(2), memberStatus(member), member.email || '', member.iban || '']);
  const csv = [head, ...rows].map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(';')).join('\r\n');
  download(new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' }), 'Mitglieder.csv');
}
function pad(value: number) { return String(value).padStart(2, '0'); }
function today() { return new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date()); }
function monthLabel() { return new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' }).format(new Date()); }

// Nur Felder senden, die im Formular stehen: Ein fehlendes Feld darf nie als „leer“ gespeichert werden.
function memberInput(form: HTMLFormElement): Partial<MemberInput> {
  const data = new FormData(form); const input: Record<string, unknown> = {};
  for (const [key, value] of data) if (key !== 'annualFee' && typeof value === 'string') input[key] = value;
  for (const key of ['imageConsent', 'emailConsent']) if (form.elements.namedItem(key)) input[key] = data.has(key);
  if (data.has('annualFee')) input.annualFeeCents = data.get('annualFee') === '' ? null : Math.round(Number(data.get('annualFee')) * 100);
  return input as Partial<MemberInput>;
}
async function request<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  const data = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(data.error || `Der Server antwortet mit HTTP ${response.status}.`);
  return data;
}
function formText(data: FormData, key: string) { const value = data.get(key); return typeof value === 'string' ? value : ''; }
function initials(member: Member) { return `${member.firstName[0] || ''}${member.lastName[0] || ''}`.toUpperCase(); }
function dateDe(value?: string) { return value ? new Intl.DateTimeFormat('de-DE').format(new Date(`${value}T12:00:00Z`)) : '–'; }
function euro(cents: number) { return new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(cents / 100); }
function amount(cents: number) { return new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents / 100); }
function filename(response: Response, fallback: string) { return response.headers.get('Content-Disposition')?.match(/filename="(.+)"/)?.[1] || fallback; }
function download(blob: Blob, name: string) { const url = URL.createObjectURL(blob); const anchor = document.createElement('a'); anchor.href = url; anchor.download = name; anchor.click(); URL.revokeObjectURL(url); }
