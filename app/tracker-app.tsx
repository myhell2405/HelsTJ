"use client";

import {
  ArrowLeft,
  BriefcaseBusiness,
  Building2,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleUserRound,
  Download,
  Eye,
  FilePlus2,
  Filter,
  LogIn,
  LogOut,
  ListTodo,
  Pencil,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { Document, HeadingLevel, Packer, Paragraph } from "docx";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import AuthForm from "./auth-form";
import PasswordInput from "./password-input";

type Job = {
  id: number;
  company: string;
  role: string;
  category: string;
  location: string;
  sector: string;
  employerType: string;
  status: string;
  deadline: string;
  source: string;
  sourceUrl: string;
  applicationUrl: string;
  note: string;
  createdAt: string;
  createdBy: string;
  appliedDate: string;
  updated: string;
};

type Todo = { id: number; parent_id: number | null; title: string; completed: number; created_at?: string };
type DailyNote = { note_date: string; note: string; updated_at: string };
type DailyNotesResponse = { todayDate: string; yesterdayDate: string; notes: DailyNote[] };
type Session = { username: string; email: string | null } | null;
type PendingAccountUpdate = {
  verificationEmail: string;
  verificationLabel: string;
  newEmailVerificationRequired: boolean;
  newEmailVerification: string | null;
  passwordChangePending: boolean;
};
type Page = "dashboard" | "jobs" | "todos";

type ImportedJobDraft = Partial<Job> & {
  hasExplicitStatus?: boolean;
  hasExplicitCategory?: boolean;
  hasExplicitLocation?: boolean;
};
type ImportPreview = { jobs: ImportedJobDraft[]; totalRows: number; skippedRows: number; fileName: string };

const EMPTY_JOB: Omit<Job, "id"> = {
  company: "",
  role: "",
  category: "Lainnya",
  location: "Jabodetabek",
  sector: "",
  employerType: "",
  status: "watchlist",
  deadline: "",
  source: "",
  sourceUrl: "",
  applicationUrl: "",
  note: "",
  createdAt: "",
  createdBy: "",
  appliedDate: "",
  updated: "",
};

function normalizeJobName(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("id");
}

function getDiaryMonthRange(month: string): { start: string; end: string } {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!match) return { start: "", end: "" };
  const year = Number(match[1]);
  const monthNumber = Number(match[2]);
  return {
    start: `${month}-01`,
    end: new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10),
  };
}

const STATUS_LABELS: Record<string, string> = {
  watchlist: "Pantauan",
  applied: "Sudah dilamar",
  in_process: "Diproses",
  rejected: "Ditolak",
};

function normalizeJobStatus(status: string | undefined): string {
  if (status === "applied" || status === "in_process" || status === "rejected") return status;
  if (status === "verify") return "in_process";
  return "watchlist";
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(typeof body.error === "string" ? body.error : `Permintaan gagal (${response.status}).`);
  }
  return body as T;
}

function Logo() {
  return (
    <a className="brand" href="/" aria-label="HelsTJ, halaman utama">
      <span className="brand-mark">HelsTJ</span>
      <span>hels<em>tj</em></span>
    </a>
  );
}

function safeExternalUrl(value: string): string {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}

function Topbar({
  session,
  page,
  onNavigate,
  onLogout,
  onProfile,
}: {
  session: Session;
  page: Page;
  onNavigate: (page: Page) => void;
  onLogout: () => void;
  onProfile: () => void;
}) {
  const navLinks: { page: Page; label: string; icon: React.ReactNode }[] = [
    { page: "dashboard", label: "Dashboard", icon: <BriefcaseBusiness size={15} /> },
    { page: "jobs", label: "Lowongan", icon: <FilePlus2 size={15} /> },
    { page: "todos", label: "To Do", icon: <ListTodo size={15} /> },
  ];
  return (
    <header className="topbar topbar-admin">
      <Logo />
      <nav className="admin-navbar" aria-label="Navigasi dashboard">
          {navLinks.map((item) => (
            <button
              key={item.page}
              className={`admin-nav-link ${page === item.page ? "active" : ""}`}
              aria-current={page === item.page ? "page" : undefined}
              onClick={() => onNavigate(item.page)}
            >
              {item.icon}{item.label}
            </button>
          ))}
      </nav>
      <div className="top-actions">
        {session && (
          <>
            <button className="top-user-name" onClick={onProfile} title="Edit profil">{session.username}</button>
            <button className="top-profile-icon" onClick={onProfile} aria-label="Edit profil" title="Edit profil">
              <CircleUserRound size={18} />
            </button>
            <button className="top-logout-button" onClick={onLogout} aria-label="Keluar" title="Keluar">
              <LogOut size={17} />
            </button>
          </>
        )}
      </div>
    </header>
  );
}

function JobFields({
  initial,
  submitLabel,
  onSubmit,
}: {
  initial: Partial<Job>;
  submitLabel: string;
  onSubmit: (job: Omit<Job, "id">) => Promise<void>;
}) {
  const [values, setValues] = useState({ ...EMPTY_JOB, ...initial });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function change(field: keyof Omit<Job, "id">, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await onSubmit(values);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Lowongan gagal disimpan.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <div className="form-grid">
        <label className="form-field">Nama perusahaan
          <input className="control" required maxLength={200} value={values.company} onChange={(e) => change("company", e.target.value)} />
        </label>
        <label className="form-field">Posisi
          <input className="control" required maxLength={300} value={values.role} onChange={(e) => change("role", e.target.value)} />
        </label>
        <label className="form-field">Kategori
          <input className="control" maxLength={100} value={values.category} onChange={(e) => change("category", e.target.value)} />
        </label>
        <label className="form-field">Lokasi
          <input className="control" required maxLength={150} value={values.location} onChange={(e) => change("location", e.target.value)} />
        </label>
        <label className="form-field">Batas waktu
          <input className="control" maxLength={200} value={values.deadline} onChange={(e) => change("deadline", e.target.value)} />
        </label>
        <label className="form-field">Sumber lowongan
          <input className="control" maxLength={1000} value={values.source} onChange={(e) => change("source", e.target.value)} />
        </label>
        <label className="form-field span-two">Link sumber
          <input className="control" type="url" maxLength={2000} placeholder="https://" value={values.sourceUrl} onChange={(e) => change("sourceUrl", e.target.value)} />
        </label>
      </div>
      {error && <p className="notice" role="alert">{error}</p>}
      <div className="dialog-actions">
        <button className="button button-primary" disabled={busy}>
          {busy ? "Menyimpan..." : submitLabel}
        </button>
      </div>
    </form>
  );
}

function Modal({
  title,
  description,
  onClose,
  children,
  className,
}: {
  title: string;
  description?: string;
  onClose: () => void;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className="dialog-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className={`dialog ${className || ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="dialog-heading">
          <div><h2>{title}</h2>{description && <p>{description}</p>}</div>
          <button className="icon-button" onClick={onClose} aria-label="Tutup"><X size={17} /></button>
        </div>
        {children}
      </section>
    </div>
  );
}

function Stats({ jobs, companies }: {
  jobs: Job[];
  companies: number;
}) {
  const applied = jobs.filter((job) => ["applied", "in_process", "rejected"].includes(job.status)).length;
  const items = [
    { label: "Sudah dilamar", value: applied, caption: "Termasuk diproses dan ditolak", icon: <Check size={17} /> },
    { label: "Total lowongan", value: jobs.length, caption: "Di dashboard pribadi", icon: <BriefcaseBusiness size={17} /> },
    { label: "Perusahaan", value: companies, caption: "Di daftar tracker", icon: <Building2 size={17} /> },
  ];
  return <div className="stat-grid">{items.map((item) => (
    <article className="stat-card" key={item.label}>
      <div className="job-info"><span>{item.icon}{item.label}</span></div>
      <div className="stat-value">{item.value}</div><div className="stat-caption">{item.caption}</div>
    </article>
  ))}</div>;
}

function JobTable({
  jobs,
  onEdit,
  onDelete,
  onView,
  onStatus,
}: {
  jobs: Job[];
  onEdit: (job: Job) => void;
  onDelete: (job: Job) => void;
  onView: (job: Job) => void;
  onStatus: (job: Job, status: string) => void;
}) {
  if (!jobs.length) return <div className="empty-state">Belum ada lowongan untuk ditampilkan.</div>;
  return (
    <div className="table-wrap jobs-table-wrap"><table className="jobs-table">
      <thead><tr><th>NO.</th><th>POSISI</th><th>PERUSAHAAN</th><th>STATUS</th><th>URL</th><th>AKSI</th></tr></thead>
      <tbody>{jobs.map((job, index) => {
        const jobUrl = safeExternalUrl(job.applicationUrl) || safeExternalUrl(job.sourceUrl);
        return <tr key={job.id}>
          <td>{index + 1}</td>
          <td><div className="table-primary">{job.role || "—"}</div><div className="table-secondary">{job.category || ""}</div></td>
          <td>{job.company || "—"}</td>
          <td><select className="control" aria-label={`Status ${job.role}`} value={job.status} onChange={(event) => onStatus(job, event.target.value)}>
            {Object.entries(STATUS_LABELS).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
          </select></td>
          <td>{jobUrl ? <a className="table-url" href={jobUrl} target="_blank" rel="noopener noreferrer">{jobUrl}</a> : "—"}</td>
          <td><div className="row-actions">
            <button className="small-button job-action-button" onClick={() => onDelete(job)} aria-label={`Hapus ${job.role}`} title="Hapus"><Trash2 size={14} /></button>
            <button className="small-button job-action-button" onClick={() => onEdit(job)} aria-label={`Edit ${job.role}`} title="Edit"><Pencil size={14} /></button>
            <button className="small-button job-action-button" onClick={() => onView(job)} aria-label={`Lihat ${job.role}`} title="Lihat"><Eye size={14} /></button>
          </div></td>
        </tr>;
      })}</tbody>
    </table></div>
  );
}

function JobDetails({ job }: { job: Job }) {
  const externalLink = (value: string) => {
    const url = safeExternalUrl(value);
    return url
      ? <a className="table-url" href={url} target="_blank" rel="noopener noreferrer">{value}</a>
      : value || "—";
  };
  const fields: { label: string; value: React.ReactNode }[] = [
    { label: "ID", value: String(job.id) },
    { label: "Posisi", value: job.role || "—" },
    { label: "Perusahaan", value: job.company || "—" },
    { label: "Kategori", value: job.category || "—" },
    { label: "Lokasi", value: job.location || "Jabodetabek" },
    { label: "Status", value: STATUS_LABELS[job.status] || job.status || "—" },
    { label: "Batas waktu", value: job.deadline || "—" },
    { label: "Sumber", value: job.source || "—" },
    { label: "URL sumber", value: externalLink(job.sourceUrl) },
    { label: "Ditambahkan", value: job.createdAt || "—" },
    { label: "Diperbarui", value: job.updated || "—" },
  ];
  return <dl className="job-detail-grid">
    {fields.map((field) => <div key={field.label}>
      <dt>{field.label}</dt>
      <dd>{field.value}</dd>
    </div>)}
  </dl>;
}

export default function TrackerApp() {
  const [session, setSession] = useState<Session>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [todos, setTodos] = useState<Todo[]>([]);
  const [dailyNotes, setDailyNotes] = useState<DailyNotesResponse | null>(null);
  const [dailyNoteDraft, setDailyNoteDraft] = useState("");
  const [dailyNoteInitialized, setDailyNoteInitialized] = useState(false);
  const [dailyNoteBusy, setDailyNoteBusy] = useState(false);
  const [yesterdayNoteOpen, setYesterdayNoteOpen] = useState(false);
  const [yesterdayNote, setYesterdayNote] = useState<DailyNote | null>(null);
  const [yesterdayNoteLoading, setYesterdayNoteLoading] = useState(false);
  const [yesterdayNoteError, setYesterdayNoteError] = useState("");
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiPromptDraft, setAiPromptDraft] = useState("");
  const [aiPromptOpen, setAiPromptOpen] = useState(false);
  const [aiPromptBusy, setAiPromptBusy] = useState(false);
  const [diaryMonth, setDiaryMonth] = useState("");
  const [diaryStartDate, setDiaryStartDate] = useState("");
  const [diaryEndDate, setDiaryEndDate] = useState("");
  const [diaryNotes, setDiaryNotes] = useState<DailyNotesResponse | null>(null);
  const [diaryLoading, setDiaryLoading] = useState(false);
  const [diaryExportBusy, setDiaryExportBusy] = useState(false);
  const [activeDiaryIndex, setActiveDiaryIndex] = useState<number | null>(null);
  const diaryRequestId = useRef(0);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState<Page>("dashboard");
  const [selectedCompany, setSelectedCompany] = useState("");
  const [jobModal, setJobModal] = useState<Job | null | "new">(null);
  const [viewingJob, setViewingJob] = useState<Job | null>(null);
  const [accountDialog, setAccountDialog] = useState<"profile" | null>(null);
  const [accountUsername, setAccountUsername] = useState("");
  const [accountEmail, setAccountEmail] = useState("");
  const [accountNewPassword, setAccountNewPassword] = useState("");
  const [pendingAccountUpdate, setPendingAccountUpdate] = useState<PendingAccountUpdate | null>(null);
  const [verificationCode, setVerificationCode] = useState("");
  const [newEmailVerificationCode, setNewEmailVerificationCode] = useState("");
  const [accountBusy, setAccountBusy] = useState(false);
  const [accountError, setAccountError] = useState("");
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(null);
  const [importDuplicateActions, setImportDuplicateActions] = useState<Record<string, "update" | "keep">>({});
  const [importBusy, setImportBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [jobCompanyFilter, setJobCompanyFilter] = useState("all");
  const [alert, setAlert] = useState("");
  const [todoTitle, setTodoTitle] = useState("");
  const [todoParentId, setTodoParentId] = useState("");
  const [todoPage, setTodoPage] = useState(0);

  function notify(message: string) {
    setAlert(message);
    window.setTimeout(() => setAlert(""), 3800);
  }

  async function refreshJobs() {
    const result = await api<{ jobs: Job[] }>("/api/jobs");
    setJobs(result.jobs.map((job) => ({
      ...EMPTY_JOB,
      ...job,
      status: normalizeJobStatus(job.status),
      location: job.location || "Jabodetabek",
    })));
  }

  async function refreshAccountData() {
    const [todoResult, dailyNoteResult, promptResult] = await Promise.all([
      api<{ todos: Todo[] }>("/api/todos"),
      api<DailyNotesResponse>("/api/daily-notes"),
      api<{ prompt: string }>("/api/ai-prompt"),
    ]);
    setTodos(todoResult.todos);
    setDailyNotes(dailyNoteResult);
    setAiPrompt(promptResult.prompt);
    if (!diaryMonth) {
      const currentMonth = dailyNoteResult.todayDate.slice(0, 7);
      const dateRange = getDiaryMonthRange(currentMonth);
      setDiaryMonth(currentMonth);
      setDiaryStartDate(dateRange.start);
      setDiaryEndDate(dateRange.end);
      setDiaryNotes(dailyNoteResult);
    }
    if (!dailyNoteInitialized) {
      setDailyNoteDraft(dailyNoteResult.notes.find((note) => note.note_date === dailyNoteResult.todayDate)?.note ?? "");
      setDailyNoteInitialized(true);
    }
  }

  useEffect(() => {
    let active = true;
    async function initialize() {
      try {
        const sessionResult = await api<{ authenticated: boolean }>("/api/session");
        if (!active) return;
        if (sessionResult.authenticated) {
          const config = await api<{ currentUser: Session }>("/api/config");
          if (!active) return;
          setSession(config.currentUser);
          const jobsResult = await api<{ jobs: Job[] }>("/api/jobs");
          if (!active) return;
          setJobs(jobsResult.jobs.map((job) => ({
            ...EMPTY_JOB,
            ...job,
            status: normalizeJobStatus(job.status),
            location: job.location || "Jabodetabek",
          })));
          await refreshAccountData();
        } else {
          setSession(null);
        }
      } catch (error) {
        if (active) notify(error instanceof Error ? error.message : "Aplikasi gagal dimuat.");
      } finally {
        if (active) setLoading(false);
      }
    }
    void initialize();
    return () => { active = false; };
  }, []);

  const companies = useMemo(() => {
    const grouped = new Map<string, { name: string; location: string; count: number }>();
    for (const job of jobs) {
      const current = grouped.get(job.company.toLocaleLowerCase());
      if (current) current.count += 1;
      else grouped.set(job.company.toLocaleLowerCase(), {
        name: job.company,
        location: job.location || "Jabodetabek",
        count: 1,
      });
    }
    return [...grouped.values()].sort((a, b) => a.name.localeCompare(b.name, "id"));
  }, [jobs]);

  const filteredJobs = jobs.filter((job) => {
    const search = `${job.company} ${job.role} ${job.category} ${job.location}`.toLowerCase();
    return search.includes(query.toLowerCase())
      && (statusFilter === "all" || job.status === statusFilter)
      && (jobCompanyFilter === "all" || job.company.toLowerCase() === jobCompanyFilter);
  });

  async function logout() {
    try {
      await api("/api/logout", { method: "POST" });
      setSession(null);
      setPage("dashboard");
      notify("Kamu sudah keluar dari dashboard.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Gagal keluar.");
    }
  }

  async function saveJobs(nextJobs: Job[]) {
    await api("/api/jobs", { method: "PUT", body: JSON.stringify({ jobs: nextJobs }) });
    await refreshJobs();
    await refreshAccountData();
  }

  async function exportJobs() {
    try {
      const response = await fetch("/api/export/xlsx", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobs }),
      });
      if (!response.ok) {
        const failure = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(failure.error || `Ekspor gagal (${response.status}).`);
      }
      const blob = await response.blob();
      const downloadUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = downloadUrl;
      link.download = "helmy-job-tracker.xlsx";
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
      notify("File Excel berhasil diekspor.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Ekspor Excel gagal.");
    }
  }

  async function parseImportFile(file: File) {
    setImportBusy(true);
    try {
      const response = await fetch("/api/import/parse", {
        method: "POST",
        headers: {
          "Content-Type": "application/octet-stream",
          "X-File-Name": encodeURIComponent(file.name),
        },
        body: file,
      });
      const result = await response.json().catch(() => ({})) as {
        error?: string;
        jobs?: Partial<Job>[];
        totalRows?: number;
        skippedRows?: number;
      };
      if (!response.ok) throw new Error(result.error || `Impor gagal (${response.status}).`);
      if (!Array.isArray(result.jobs) || result.jobs.length === 0) {
        throw new Error("File tidak berisi lowongan valid yang bisa diimpor.");
      }
      const existingKeys = new Set(jobs.map((j) => `${normalizeJobName(j.company)}:::${normalizeJobName(j.role)}`));
      const incomingUniqueNew = new Set(
        result.jobs
          .filter((j) => j.company && j.role)
          .map((j) => `${normalizeJobName(j.company || "")}:::${normalizeJobName(j.role || "")}`)
          .filter((k) => !existingKeys.has(k))
      );
      if (jobs.length + incomingUniqueNew.size > 2000) {
        throw new Error("Jumlah lowongan akan melebihi batas 2.000 entri.");
      }
      setImportPreview({
        jobs: result.jobs,
        totalRows: result.totalRows ?? result.jobs.length,
        skippedRows: result.skippedRows ?? 0,
        fileName: file.name,
      });
      setImportDuplicateActions({});
    } catch (error) {
      notify(error instanceof Error ? error.message : "File gagal dibaca.");
    } finally {
      setImportBusy(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  const importStats = useMemo(() => {
    if (!importPreview) return { added: 0, updated: 0, retained: 0, total: 0 };
    const seen = new Set<string>();
    let added = 0;
    let updated = 0;
    let retained = 0;
    const existingKeys = new Set(
      jobs.map((j) => `${normalizeJobName(j.company)}:::${normalizeJobName(j.role)}`)
    );
    for (const j of importPreview.jobs) {
      const company = (j.company || "").trim();
      const role = (j.role || "").trim();
      if (!company || !role) continue;
      const key = `${normalizeJobName(company)}:::${normalizeJobName(role)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (existingKeys.has(key)) {
        const existing = jobs.find((job) => `${normalizeJobName(job.company)}:::${normalizeJobName(job.role)}` === key);
        if (existing?.status !== "watchlist" && importDuplicateActions[key] === "update") updated++;
        else retained++;
      } else {
        added++;
      }
    }
    return { added, updated, retained, total: seen.size };
  }, [importPreview, jobs, importDuplicateActions]);

  async function applyImport() {
    if (!importPreview) return;
    setImportBusy(true);
    const now = new Date();
    const date = now.toISOString().slice(0, 10);
    const existingIndexByKey = new Map<string, number>();
    jobs.forEach((job, index) => {
      const key = `${normalizeJobName(job.company)}:::${normalizeJobName(job.role)}`;
      if (!existingIndexByKey.has(key)) {
        existingIndexByKey.set(key, index);
      }
    });

    const nextJobs: Job[] = [...jobs];
    let nextId = Math.max(0, ...jobs.map((job) => job.id));
    let updatedCount = 0;
    let addedCount = 0;
    let retainedCount = 0;

    for (const incoming of importPreview.jobs) {
      const company = (incoming.company || "").trim();
      const role = (incoming.role || "").trim();
      if (!company || !role) continue;
      const key = `${normalizeJobName(company)}:::${normalizeJobName(role)}`;

      if (existingIndexByKey.has(key)) {
        const idx = existingIndexByKey.get(key)!;
        const existing = nextJobs[idx];
        if (existing.status === "watchlist" || importDuplicateActions[key] !== "update") {
          retainedCount++;
          continue;
        }
        const hasExplicitCategory = Boolean(incoming.hasExplicitCategory ?? (incoming.category && incoming.category.trim() !== "Lainnya"));
        const hasExplicitLocation = Boolean(incoming.hasExplicitLocation ?? (incoming.location && incoming.location.trim() !== "Jabodetabek"));
        const hasExplicitStatus = Boolean(incoming.hasExplicitStatus ?? (incoming.status && incoming.status.trim() !== "watchlist"));

        nextJobs[idx] = {
          ...existing,
          ...incoming,
          id: existing.id,
          company,
          role,
          category: hasExplicitCategory ? (incoming.category?.trim() || "Lainnya") : (existing.category || "Lainnya"),
          location: hasExplicitLocation ? (incoming.location?.trim() || "Jabodetabek") : (existing.location || "Jabodetabek"),
          sector: incoming.sector?.trim() || existing.sector || "",
          employerType: incoming.employerType?.trim() || existing.employerType || "",
          status: hasExplicitStatus ? (incoming.status?.trim() || "watchlist") : (existing.status || "watchlist"),
          deadline: incoming.deadline?.trim() || existing.deadline || "",
          source: incoming.source?.trim() || existing.source || "",
          sourceUrl: incoming.sourceUrl?.trim() || existing.sourceUrl || "",
          applicationUrl: incoming.applicationUrl?.trim() || existing.applicationUrl || "",
          note: incoming.note?.trim() || existing.note || "",
          appliedDate: incoming.appliedDate?.trim() || existing.appliedDate || "",
          createdAt: existing.createdAt || incoming.createdAt || now.toISOString(),
          createdBy: existing.createdBy || session?.username || "",
          updated: date,
        };
        updatedCount++;
      } else {
        nextId++;
        const newJob: Job = {
          ...EMPTY_JOB,
          ...incoming,
          id: nextId,
          company,
          role,
          category: incoming.category?.trim() || "Lainnya",
          location: incoming.location?.trim() || "Jabodetabek",
          sector: incoming.sector?.trim() || "",
          employerType: incoming.employerType?.trim() || "",
          status: incoming.status?.trim() || "watchlist",
          deadline: incoming.deadline?.trim() || "",
          source: incoming.source?.trim() || "",
          sourceUrl: incoming.sourceUrl?.trim() || "",
          applicationUrl: incoming.applicationUrl?.trim() || "",
          note: incoming.note?.trim() || "",
          appliedDate: incoming.appliedDate?.trim() || "",
          createdAt: incoming.createdAt || now.toISOString(),
          createdBy: session?.username || "",
          updated: date,
        };
        nextJobs.push(newJob);
        existingIndexByKey.set(key, nextJobs.length - 1);
        addedCount++;
      }
    }

    try {
      await saveJobs(nextJobs);
      setImportPreview(null);
      if (updatedCount > 0 && addedCount > 0) {
        notify(`${addedCount} lowongan baru ditambahkan, ${updatedCount} duplikat diperbarui, ${retainedCount} lowongan lama dipertahankan.`);
      } else if (updatedCount > 0) {
        notify(`${updatedCount} duplikat diperbarui, ${retainedCount} lowongan lama dipertahankan.`);
      } else if (addedCount > 0) {
        notify(`${addedCount} lowongan baru ditambahkan, ${retainedCount} lowongan lama dipertahankan.`);
      } else {
        notify(`${retainedCount} lowongan lama dipertahankan; tidak ada lowongan baru yang ditambahkan.`);
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : "Lowongan gagal diimpor.");
    } finally {
      setImportBusy(false);
    }
  }

  async function saveJob(draft: Omit<Job, "id">) {
    const editing = jobModal !== null && jobModal !== "new";
    const editedId = editing ? jobModal.id : null;
    const duplicate = jobs.some((job) => job.id !== editedId
      && normalizeJobName(job.company) === normalizeJobName(draft.company)
      && normalizeJobName(job.role) === normalizeJobName(draft.role));
    if (duplicate) {
      throw new Error(`Lowongan ${draft.role} di ${draft.company} sudah terdaftar. Periksa nama posisi dan perusahaan.`);
    }
    const editedJob: Job = {
      ...EMPTY_JOB,
      ...draft,
      id: editing ? jobModal.id : Math.max(0, ...jobs.map((job) => job.id)) + 1,
      createdAt: editing ? jobModal.createdAt : new Date().toISOString(),
      createdBy: editing ? jobModal.createdBy : session?.username || "",
      updated: new Date().toISOString().slice(0, 10),
    };
    const next = editing
      ? jobs.map((job) => job.id === editedJob.id ? editedJob : job)
      : [...jobs, editedJob];
    await saveJobs(next);
    setJobModal(null);
    notify(editing ? "Lowongan berhasil diperbarui." : "Lowongan berhasil ditambahkan.");
  }

  async function deleteJob(job: Job) {
    if (!window.confirm(`Hapus lowongan ${job.role} di ${job.company}?`)) return;
    try {
      await saveJobs(jobs.filter((item) => item.id !== job.id));
      notify("Lowongan berhasil dihapus.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Lowongan gagal dihapus.");
    }
  }

  async function clearJobs() {
    if (!window.confirm("Kosongkan seluruh daftar lowongan? Tindakan ini tidak dapat dibatalkan.")) return;
    try {
      await saveJobs([]);
      setSelectedCompany("");
      setJobCompanyFilter("all");
      notify("Seluruh lowongan berhasil dikosongkan.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Daftar lowongan gagal dikosongkan.");
    }
  }

  async function updateStatus(job: Job, status: string) {
    try {
      await saveJobs(jobs.map((item) => item.id === job.id ? { ...item, status } : item));
      notify("Status lowongan diperbarui.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Status gagal diperbarui.");
    }
  }

  async function addTodo(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (todoParentId && !todoOptions.some((todo) => String(todo.id) === todoParentId)) {
      notify("Subtugas hanya bisa ditambahkan ke tugas utama yang belum selesai.");
      return;
    }
    try {
      await api("/api/todos", {
        method: "POST",
        body: JSON.stringify({
          title: todoTitle,
          parentId: todoParentId ? Number(todoParentId) : null,
        }),
      });
      setTodoTitle("");
      setTodoParentId("");
      setTodoPage(0);
      await refreshAccountData();
      notify("Tugas berhasil ditambahkan.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Tugas gagal ditambahkan.");
    }
  }

  async function toggleTodo(todo: Todo) {
    try {
      await api(`/api/todos/${todo.id}`, {
        method: "PATCH",
        body: JSON.stringify({ completed: !todo.completed }),
      });
      if (!todo.completed && todo.parent_id === null && String(todo.id) === todoParentId) {
        setTodoParentId("");
      }
      setTodoPage(0);
      await refreshAccountData();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Status tugas gagal diperbarui.");
    }
  }

  async function deleteTodo(todo: Todo) {
    const hasChildren = todos.some((item) => item.parent_id === todo.id);
    if (!window.confirm(hasChildren
      ? `Hapus "${todo.title}" beserta semua subtugasnya?`
      : `Hapus tugas "${todo.title}"?`)) return;
    try {
      await api(`/api/todos/${todo.id}`, { method: "DELETE" });
      await refreshAccountData();
      notify("Tugas berhasil dihapus.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Tugas gagal dihapus.");
    }
  }

  async function clearTodos() {
    if (!window.confirm("Kosongkan seluruh to do list? Tindakan ini tidak dapat dibatalkan.")) return;
    try {
      await api("/api/todos", { method: "DELETE" });
      setTodoParentId("");
      setTodoPage(0);
      await refreshAccountData();
      notify("To do list berhasil dikosongkan.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "To do list gagal dikosongkan.");
    }
  }

  const compareTodos = (a: Todo, b: Todo) => {
    const completedDiff = Number(Boolean(a.completed)) - Number(Boolean(b.completed));
    if (completedDiff !== 0) return completedDiff;
    const timeA = a.created_at ? Date.parse(a.created_at.replace(" ", "T") + (a.created_at.endsWith("Z") ? "" : "Z")) : 0;
    const timeB = b.created_at ? Date.parse(b.created_at.replace(" ", "T") + (b.created_at.endsWith("Z") ? "" : "Z")) : 0;
    if (!Number.isNaN(timeA) && !Number.isNaN(timeB) && timeA !== timeB) {
      return timeB - timeA;
    }
    return b.id - a.id;
  };

  const todoChildren = useMemo(() => {
    const children = new Map<number, Todo[]>();
    for (const todo of todos) {
      const parentId = todo.parent_id ?? 0;
      children.set(parentId, [...(children.get(parentId) ?? []), todo]);
    }
    for (const childrenForParent of children.values()) {
      childrenForParent.sort(compareTodos);
    }
    return children;
  }, [todos]);
  const todoOptions = useMemo(
    () => (todoChildren.get(0) ?? []).filter((todo) => !todo.completed),
    [todoChildren],
  );
  const todoEntries = useMemo(() => {
    const entries: { todo: Todo; depth: number }[] = [];
    function collect(parentId: number, depth: number) {
      for (const todo of todoChildren.get(parentId) ?? []) {
        entries.push({ todo, depth });
        collect(todo.id, depth + 1);
      }
    }
    collect(0, 0);
    return entries.sort((a, b) => compareTodos(a.todo, b.todo));
  }, [todoChildren]);
  const todoPageCount = Math.max(1, Math.ceil(todoEntries.length / 10));
  const currentTodoPage = Math.min(todoPage, todoPageCount - 1);
  const pageTodos = todoEntries.slice(currentTodoPage * 10, currentTodoPage * 10 + 10);
  const completedTodoCount = todos.filter((todo) => todo.completed).length;
  const todayNote = dailyNotes?.notes.find((note) => note.note_date === dailyNotes.todayDate);
  const diaryEntries = diaryNotes?.notes.filter((note) => note.note.trim()) ?? [];
  const diaryRangeInvalid = !diaryStartDate || !diaryEndDate || diaryStartDate > diaryEndDate;
  const diaryRangeEntries = diaryRangeInvalid
    ? []
    : diaryEntries.filter((entry) => entry.note_date >= diaryStartDate && entry.note_date <= diaryEndDate);
  const activeDiaryEntry = activeDiaryIndex === null ? null : diaryRangeEntries[activeDiaryIndex] ?? null;

  function openProfile() {
    if (!pendingAccountUpdate && session) {
      setAccountUsername(session.username);
      setAccountEmail(session.email ?? "");
      setAccountNewPassword("");
    }
    setAccountError("");
    setAccountDialog("profile");
  }

  async function requestAccountVerification(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    setAccountBusy(true);
    setAccountError("");
    try {
      const result = await api<PendingAccountUpdate>("/api/account/verification", {
        method: "POST",
        body: JSON.stringify({
          username: accountUsername,
          email: accountEmail,
          newPassword: accountNewPassword,
        }),
      });
      setPendingAccountUpdate(result);
      setVerificationCode("");
      setNewEmailVerificationCode("");
      setAccountNewPassword("");
    } catch (error) {
      setAccountError(error instanceof Error ? error.message : "Kode verifikasi gagal dikirim.");
    } finally {
      setAccountBusy(false);
    }
  }

  async function resendAccountVerification() {
    setAccountBusy(true);
    setAccountError("");
    try {
      const result = await api<PendingAccountUpdate>("/api/account/verification/resend", {
        method: "POST",
      });
      setPendingAccountUpdate(result);
      setVerificationCode("");
      setNewEmailVerificationCode("");
    } catch (error) {
      setAccountError(error instanceof Error ? error.message : "Kode verifikasi gagal dikirim.");
    } finally {
      setAccountBusy(false);
    }
  }

  async function verifyAccountUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAccountBusy(true);
    setAccountError("");
    try {
      const result = await api<{ username: string; email: string }>("/api/account/verify", {
        method: "POST",
        body: JSON.stringify({
          currentCode: verificationCode,
          newEmailCode: newEmailVerificationCode,
        }),
      });
      setSession((current) => current ? { ...current, username: result.username, email: result.email } : current);
      setPendingAccountUpdate(null);
      setAccountDialog(null);
      setVerificationCode("");
      setNewEmailVerificationCode("");
      setAccountNewPassword("");
      notify("Perubahan akun berhasil diverifikasi dan disimpan.");
    } catch (error) {
      setAccountError(error instanceof Error ? error.message : "Kode verifikasi tidak valid.");
    } finally {
      setAccountBusy(false);
    }
  }

  async function saveDailyNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setDailyNoteBusy(true);
    try {
      const result = await api<DailyNotesResponse>("/api/daily-notes", {
        method: "PUT",
        body: JSON.stringify({ note: dailyNoteDraft }),
      });
      setDailyNotes(result);
      if (diaryMonth === result.todayDate.slice(0, 7)) setDiaryNotes(result);
      setDailyNoteDraft(result.notes.find((note) => note.note_date === result.todayDate)?.note ?? "");
      setDailyNoteInitialized(true);
      notify("Catatan hari ini berhasil disimpan.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Catatan harian gagal disimpan.");
    } finally {
      setDailyNoteBusy(false);
    }
  }

  async function openYesterdayNote() {
    setYesterdayNoteOpen(true);
    setYesterdayNote(null);
    setYesterdayNoteError("");
    const yesterdayDate = dailyNotes?.yesterdayDate;
    if (!yesterdayDate) {
      setYesterdayNoteError("Tanggal catatan kemarin belum tersedia.");
      return;
    }

    const cachedNote = dailyNotes.notes.find((note) => note.note_date === yesterdayDate);
    if (cachedNote) {
      setYesterdayNote(cachedNote.note.trim() ? cachedNote : null);
      return;
    }

    setYesterdayNoteLoading(true);
    try {
      const month = yesterdayDate.slice(0, 7);
      const result = await api<DailyNotesResponse>(`/api/daily-notes?month=${encodeURIComponent(month)}`);
      const note = result.notes.find((entry) => entry.note_date === yesterdayDate);
      setYesterdayNote(note?.note.trim() ? note : null);
    } catch (error) {
      setYesterdayNoteError(error instanceof Error ? error.message : "Catatan kemarin gagal dimuat.");
    } finally {
      setYesterdayNoteLoading(false);
    }
  }

  async function saveAiPrompt(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAiPromptBusy(true);
    try {
      const result = await api<{ prompt: string }>("/api/ai-prompt", {
        method: "PUT",
        body: JSON.stringify({ prompt: aiPromptDraft }),
      });
      setAiPrompt(result.prompt);
      setAiPromptDraft(result.prompt);
      setAiPromptOpen(false);
      notify(aiPrompt ? "Prompt AI berhasil diperbarui." : "Prompt AI berhasil disimpan.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Prompt AI gagal disimpan.");
    } finally {
      setAiPromptBusy(false);
    }
  }

  function formatNoteDate(date: string): string {
    return new Date(`${date}T12:00:00`).toLocaleDateString("id-ID", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  }

  function formatDiaryMonth(month: string): string {
    return new Date(`${month}-01T12:00:00`).toLocaleDateString("id-ID", {
      month: "long",
      year: "numeric",
    });
  }

  async function changeDiaryMonth(month: string) {
    setDiaryMonth(month);
    const dateRange = getDiaryMonthRange(month);
    setDiaryStartDate(dateRange.start);
    setDiaryEndDate(dateRange.end);
    setActiveDiaryIndex(null);
    const requestId = ++diaryRequestId.current;
    if (!month || !dateRange.start) {
      setDiaryNotes(null);
      setDiaryLoading(false);
      return;
    }
    if (month === dailyNotes?.todayDate.slice(0, 7) && dailyNotes) {
      setDiaryNotes(dailyNotes);
      setDiaryLoading(false);
      return;
    }

    setDiaryNotes(null);
    setDiaryLoading(true);
    try {
      const result = await api<DailyNotesResponse>(`/api/daily-notes?month=${encodeURIComponent(month)}`);
      if (requestId === diaryRequestId.current) setDiaryNotes(result);
    } catch (error) {
      if (requestId === diaryRequestId.current) {
        notify(error instanceof Error ? error.message : "Diary gagal dimuat.");
      }
    } finally {
      if (requestId === diaryRequestId.current) setDiaryLoading(false);
    }
  }

  async function exportDiary() {
    if (!diaryMonth || diaryRangeInvalid || diaryRangeEntries.length === 0) return;
    setDiaryExportBusy(true);
    try {
      const children = [
        new Paragraph({
          text: `Diary ${formatDiaryMonth(diaryMonth)} (${formatNoteDate(diaryStartDate)} - ${formatNoteDate(diaryEndDate)})`,
          heading: HeadingLevel.TITLE,
        }),
        ...diaryRangeEntries.flatMap((entry) => [
          new Paragraph({ text: formatNoteDate(entry.note_date), heading: HeadingLevel.HEADING_1 }),
          ...entry.note.split(/\r?\n/).map((line) => new Paragraph({ text: line || " " })),
        ]),
      ];
      const docxDocument = new Document({ sections: [{ children }] });
      const blob = await Packer.toBlob(docxDocument);
      const downloadUrl = URL.createObjectURL(blob);
      const link = window.document.createElement("a");
      link.href = downloadUrl;
      link.download = `diary-${diaryStartDate}-to-${diaryEndDate}.docx`;
      window.document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
      notify("Diary berhasil diekspor ke DOCX.");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Ekspor diary gagal.");
    } finally {
      setDiaryExportBusy(false);
    }
  }

  function renderTodo(todo: Todo, number: number, depth = 0): React.ReactNode {
    return (
      <div className={`todo-task ${depth ? "todo-task-child" : ""}`} key={todo.id}>
        <div className="todo-task-row">
          <label className={`todo-task-label ${todo.completed ? "completed" : ""}`}>
            <input
              type="checkbox"
              checked={Boolean(todo.completed)}
              onChange={() => void toggleTodo(todo)}
              aria-label={`Tandai ${todo.title} ${todo.completed ? "belum selesai" : "selesai"}`}
            />
            <span className="todo-number">{number}.</span>
            <span>{todo.title}</span>
          </label>
          <button className="small-button todo-delete" onClick={() => void deleteTodo(todo)} aria-label={`Hapus ${todo.title}`}>
            <Trash2 size={13} />
          </button>
        </div>
      </div>
    );
  }

  function openCompany(name: string) {
    setSelectedCompany(name);
    setJobCompanyFilter(name.toLowerCase());
    setQuery("");
    setStatusFilter("all");
    setPage("jobs");
  }

  return (
    <div className="shell">
      {session && <Topbar
        session={session}
        page={page}
        onNavigate={(target) => {
          setPage(target);
          setSelectedCompany("");
          if (target === "jobs") setJobCompanyFilter("all");
        }}
        onLogout={() => void logout()}
        onProfile={openProfile}
      />}
      {loading ? <main className="content loading">Memuat dashboard...</main> : !session ? (
        <main className="login-wrap login-root-wrap"><AuthForm /></main>
      ) : (
        <main className="content admin-layout">
          <section className="admin-page">
            {page === "dashboard" && <>
              <div className="admin-title"><div><h1>Dashboard</h1><p>Ringkasan tracker pribadi kamu.</p></div></div>
              <Stats jobs={jobs} companies={companies.length} />
              <div className="panel">
                <div className="panel-heading"><div><h2>Perusahaan dalam tracker</h2><p>Kelola perusahaan dan lowongan yang sedang dilacak.</p></div>
                  <button className="small-button" onClick={() => { setSelectedCompany(""); setJobCompanyFilter("all"); setPage("jobs"); }}>Lihat semua lowongan <ChevronRight size={13} /></button>
                </div>
                <CompanyTable companies={companies.slice(0, 5)} onOpen={openCompany} />
              </div>
            </>}

            {page === "jobs" && <>
              <div className="admin-title"><div>{selectedCompany && <button className="button button-quiet" onClick={() => { setSelectedCompany(""); setJobCompanyFilter("all"); }}><ArrowLeft size={15} /> Kembali ke semua lowongan</button>}
                <h1>{selectedCompany || "Daftar lowongan"}</h1><p>{selectedCompany ? "Lowongan yang dilacak dari perusahaan ini." : "Atur, cari, dan perbarui lowongan tracker."}</p></div>
                <div className="jobs-actions">
                  <input ref={fileInput} className="visually-hidden" type="file" accept=".xlsx,.csv" aria-label="Pilih file Excel atau CSV" onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    if (file) void parseImportFile(file);
                  }} />
                  <button className="button button-secondary" disabled={importBusy} onClick={() => fileInput.current?.click()}><Upload size={15} /> {importBusy ? "Memproses..." : "Impor Excel"}</button>
                  <button className="button button-secondary" onClick={() => { setAiPromptDraft(aiPrompt); setAiPromptOpen(true); }}><Sparkles size={15} /> Promt Ai</button>
                  <button className="button button-secondary" onClick={() => void exportJobs()}><Download size={15} /> Ekspor Excel</button>
                  <button className="button button-danger" disabled={jobs.length === 0} onClick={() => void clearJobs()}><Trash2 size={15} /> Kosongkan lowongan</button>
                  <button className="button button-primary" onClick={() => setJobModal("new")}><FilePlus2 size={15} /> Tambah lowongan</button>
                </div></div>
              <div className="panel">
                <div className="admin-filter">
                  <label className="searchbox"><Search size={15} /><input className="control" placeholder="Cari lowongan..." value={query} onChange={(event) => setQuery(event.target.value)} /></label>
                  <select className="control" aria-label="Filter status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
                    <option value="all">Semua status</option>{Object.entries(STATUS_LABELS).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
                  </select>
                  <select className="control" aria-label="Filter perusahaan" value={jobCompanyFilter} onChange={(event) => setJobCompanyFilter(event.target.value)}>
                    <option value="all">Semua perusahaan</option>{companies.map((company) => <option key={company.name} value={company.name.toLowerCase()}>{company.name}</option>)}
                  </select>
                  <span className="job-count"><Filter size={13} /> {filteredJobs.length} hasil</span>
                </div>
                <JobTable
                  jobs={filteredJobs}
                  onEdit={(job) => setJobModal(job)}
                  onDelete={(job) => void deleteJob(job)}
                  onView={setViewingJob}
                  onStatus={(job, status) => void updateStatus(job, status)}
                />
              </div>
            </>}

            {page === "todos" && <>
              <div className="admin-title">
                <div><h1>To Do List</h1><p>Atur tugas dan tandai progresmu satu per satu.</p></div>
                <span className="pill">{completedTodoCount} / {todos.length} selesai</span>
              </div>
                <div className="todo-columns">
                  <div className="panel todo-panel">
                    <div className="panel-heading">
                      <div><h2>Daftar tugas</h2><p>Tugas dan subtugas tersimpan di akun pribadimu.</p></div>
                      <button className="button button-danger" disabled={todos.length === 0} onClick={() => void clearTodos()}><Trash2 size={14} /> Kosongkan to do</button>
                    </div>
                    <form className="todo-form" onSubmit={(event) => void addTodo(event)}>
                      <input
                        className="control"
                        aria-label="Nama tugas baru"
                        placeholder="Tulis tugas baru..."
                        maxLength={300}
                        required
                        value={todoTitle}
                        onChange={(event) => setTodoTitle(event.target.value)}
                      />
                      <select
                        className="control"
                        aria-label="Induk tugas"
                        value={todoParentId}
                        onChange={(event) => setTodoParentId(event.target.value)}
                      >
                        <option value="">Tugas utama</option>
                        {todoOptions.map((todo) => (
                          <option key={todo.id} value={todo.id}>
                            ↳ {todo.title}
                          </option>
                        ))}
                      </select>
                      <button className="button button-primary"><ListTodo size={15} /> Tambah tugas</button>
                    </form>
                    <div className="todo-list">
                      {todoEntries.length
                        ? pageTodos.map(({ todo, depth }, index) => {
                            const showCompletedHeading = Boolean(todo.completed)
                              && (index === 0 || !pageTodos[index - 1].todo.completed);
                            return (
                              <div key={todo.id} className={showCompletedHeading ? "todo-completed-group" : undefined}>
                                {showCompletedHeading && (
                                  <div className="todo-completed-heading">Selesai ({completedTodoCount})</div>
                                )}
                                {renderTodo(todo, currentTodoPage * 10 + index + 1, depth)}
                              </div>
                            );
                          })
                        : <div className="empty-state">Belum ada tugas. Tambahkan tugas pertamamu di atas.</div>}
                    </div>
                    {todoPageCount > 1 && <div className="todo-pagination" aria-label="Navigasi halaman tugas">
                      <button
                        className="small-button"
                        onClick={() => setTodoPage(Math.max(0, currentTodoPage - 1))}
                        disabled={currentTodoPage === 0}
                        aria-label="Halaman sebelumnya"
                      >
                        <ChevronLeft size={15} /> Sebelumnya
                      </button>
                      <span>Halaman {currentTodoPage + 1} dari {todoPageCount}</span>
                      <button
                        className="small-button"
                        onClick={() => setTodoPage(Math.min(todoPageCount - 1, currentTodoPage + 1))}
                        disabled={currentTodoPage >= todoPageCount - 1}
                        aria-label="Halaman berikutnya"
                      >
                        Berikutnya <ChevronRight size={15} />
                      </button>
                    </div>}
                  </div>
                  <section className="panel daily-note-panel">
                    <div className="panel-heading">
                      <div><h2>Catatan harian</h2><p>Tulis progres atau hal yang ingin dilanjutkan besok.</p></div>
                    </div>
                    {dailyNotes && <form className="daily-note-form" onSubmit={(event) => void saveDailyNote(event)}>
                      <label className="daily-note-today" htmlFor="daily-note-input">
                        Hari ini · {formatNoteDate(dailyNotes.todayDate)}
                      </label>
                      <textarea
                        id="daily-note-input"
                        className="control daily-note-input"
                        maxLength={10000}
                        placeholder="Apa yang sudah dikerjakan? Apa yang perlu dilanjutkan besok?"
                        value={dailyNoteDraft}
                        onChange={(event) => setDailyNoteDraft(event.target.value)}
                      />
                      <div className="daily-note-actions">
                        <button
                          className="button button-secondary"
                          type="button"
                          onClick={() => void openYesterdayNote()}
                          disabled={yesterdayNoteLoading}
                        >
                          <CalendarDays size={15} /> Catatan kemarin
                        </button>
                        <button className="button button-primary" type="submit" disabled={dailyNoteBusy}>
                          {dailyNoteBusy ? "Menyimpan..." : todayNote ? "Perbarui catatan" : "Simpan catatan"}
                        </button>
                      </div>
                    </form>}
                    <div className="daily-diary">
                      <div className="daily-diary-heading">
                        <h3>Diary</h3>
                      </div>
                      <div className="daily-diary-actions">
                        <input
                          className="control daily-diary-month"
                          type="month"
                          aria-label="Pilih bulan diary"
                          value={diaryMonth}
                          onChange={(event) => void changeDiaryMonth(event.target.value)}
                        />
                        <div className="daily-diary-range">
                          <label className="daily-diary-field">Dari
                            <input
                              className="control daily-diary-date"
                              type="date"
                              aria-label="Tanggal awal diary"
                              value={diaryStartDate}
                              min={getDiaryMonthRange(diaryMonth).start}
                              max={getDiaryMonthRange(diaryMonth).end}
                              onChange={(event) => {
                                setDiaryStartDate(event.target.value);
                                setActiveDiaryIndex(null);
                              }}
                            />
                          </label>
                          <label className="daily-diary-field">Sampai
                            <input
                              className="control daily-diary-date"
                              type="date"
                              aria-label="Tanggal akhir diary"
                              value={diaryEndDate}
                              min={getDiaryMonthRange(diaryMonth).start}
                              max={getDiaryMonthRange(diaryMonth).end}
                              onChange={(event) => {
                                setDiaryEndDate(event.target.value);
                                setActiveDiaryIndex(null);
                              }}
                            />
                          </label>
                        </div>
                        <div className="daily-diary-buttons">
                          <button
                            className="button button-secondary"
                            type="button"
                            disabled={diaryLoading || diaryRangeInvalid || diaryRangeEntries.length === 0}
                            onClick={() => setActiveDiaryIndex(0)}
                          >
                            Lihat
                          </button>
                          <button
                            className="button button-secondary"
                            type="button"
                            disabled={diaryExportBusy || diaryLoading || diaryRangeInvalid || diaryRangeEntries.length === 0}
                            onClick={() => void exportDiary()}
                          >
                            <Download size={14} /> {diaryExportBusy ? "Mengekspor..." : "Ekspor DOCX"}
                          </button>
                        </div>
                      </div>
                      {diaryLoading
                        ? <p className="daily-note-empty">Memuat diary...</p>
                        : diaryRangeInvalid
                          ? <p className="daily-note-empty">Tanggal awal harus sama dengan atau sebelum tanggal akhir.</p>
                          : diaryRangeEntries.length > 0
                            ? <p className="daily-note-empty">{diaryRangeEntries.length} catatan tersedia pada rentang tanggal ini.</p>
                            : <p className="daily-note-empty">Belum ada catatan pada rentang tanggal ini.</p>}
                    </div>
                    <p className="daily-note-retention">Pilih bulan dan rentang tanggal. Rentang satu hari juga bisa dipilih.</p>
                  </section>
                </div>
            </>}
          </section>
        </main>
      )}

      {jobModal !== null && session && <Modal title={jobModal === "new" ? "Tambah lowongan" : "Edit lowongan"} description="Detail lowongan hanya tersimpan di dashboard pribadimu." onClose={() => setJobModal(null)}>
        <JobFields initial={jobModal === "new" ? EMPTY_JOB : jobModal} submitLabel={jobModal === "new" ? "Tambah lowongan" : "Simpan perubahan"} onSubmit={saveJob} />
      </Modal>}
      {viewingJob && <Modal
        title={`${viewingJob.role} — ${viewingJob.company}`}
        description="Detail lengkap lowongan."
        onClose={() => setViewingJob(null)}
      >
        <JobDetails job={viewingJob} />
      </Modal>}
      {importPreview && <Modal
        className="import-dialog"
        title="Pratinjau impor lowongan"
        description={`File: ${importPreview.fileName}. Tentukan tindakan untuk setiap duplikat posisi dan perusahaan.`}
        onClose={() => { if (!importBusy) { setImportPreview(null); setImportDuplicateActions({}); } }}
      >
        <div className="import-summary">
          <span>
            <strong>{importStats.total}</strong> lowongan valid
            {importStats.retained + importStats.updated > 0 ? ` (${importStats.added} baru, ${importStats.updated} diperbarui, ${importStats.retained} dipertahankan)` : ""}
          </span>
          <span>{importPreview.totalRows} baris dibaca · {importPreview.skippedRows} baris dilewati</span>
        </div>
        {(() => {
          const seen = new Set<string>();
          const duplicates = importPreview.jobs.flatMap((incoming) => {
            const company = (incoming.company || "").trim();
            const role = (incoming.role || "").trim();
            if (!company || !role) return [];
            const key = `${normalizeJobName(company)}:::${normalizeJobName(role)}`;
            if (seen.has(key)) return [];
            seen.add(key);
            const existing = jobs.find((job) => `${normalizeJobName(job.company)}:::${normalizeJobName(job.role)}` === key);
            return existing ? [{ key, incoming, existing }] : [];
          });
          return duplicates.length > 0 && <section className="import-duplicate-list" aria-label="Daftar lowongan duplikat">
            <h3>Lowongan duplikat ({duplicates.length})</h3>
            {duplicates.map(({ key, incoming, existing }) => {
              const locked = existing.status === "watchlist";
              const action = locked ? "keep" : (importDuplicateActions[key] || "keep");
              return <div className="import-duplicate-item" key={key}>
                <div><strong>{existing.role}</strong><span>{existing.company}</span>
                  <small>Status lama: {STATUS_LABELS[normalizeJobStatus(existing.status)]}</small></div>
                {locked ? <p className="import-duplicate-locked">Status Pantauan: data lama dipertahankan otomatis.</p> : <fieldset className="import-duplicate-actions">
                  <legend>Aksi duplikat</legend>
                  <label><input type="radio" name={`duplicate-${key}`} checked={action === "update"} onChange={() => setImportDuplicateActions((current) => ({ ...current, [key]: "update" }))} /> Perbarui lowongan</label>
                  <label><input type="radio" name={`duplicate-${key}`} checked={action === "keep"} onChange={() => setImportDuplicateActions((current) => ({ ...current, [key]: "keep" }))} /> Pertahankan lowongan lama</label>
                </fieldset>}
                <small className="import-duplicate-incoming">Data dari file: {incoming.role} · {incoming.company}</small>
              </div>;
            })}
          </section>;
        })()}
        <div className="table-wrap import-preview-table"><table>
          <thead><tr><th>PERUSAHAAN</th><th>POSISI</th><th>LOKASI</th><th>STATUS</th></tr></thead>
          <tbody>{importPreview.jobs.slice(0, 5).map((job, index) => {
            const isDup = jobs.some(
              (j) => normalizeJobName(j.company) === normalizeJobName(job.company || "")
                && normalizeJobName(j.role) === normalizeJobName(job.role || "")
            );
            return (
              <tr key={`${job.company}-${job.role}-${index}`}>
                <td className="table-primary">
                  {job.company}
                  {isDup && <span className="pill verify" style={{ marginLeft: 8, fontSize: 10 }}>Duplikat</span>}
                </td>
                <td>{job.role}</td>
                <td>{job.location || "Jabodetabek"}</td>
                <td>{STATUS_LABELS[normalizeJobStatus(job.status)]}</td>
              </tr>
            );
          })}</tbody>
        </table></div>
        {importPreview.jobs.length > 5 && <p className="table-secondary">Menampilkan 5 dari {importPreview.jobs.length} lowongan.</p>}
        <div className="dialog-actions">
          <button className="button button-secondary" disabled={importBusy} onClick={() => { setImportPreview(null); setImportDuplicateActions({}); }}>Batal</button>
          <button className="button button-primary" disabled={importBusy} onClick={() => void applyImport()}>
            {importBusy ? "Mengimpor..." : `Konfirmasi impor ${importStats.total} lowongan`}
          </button>
        </div>
      </Modal>}
      {aiPromptOpen && <Modal
        className="ai-prompt-dialog"
        title="Promt Ai"
        description="Simpan prompt yang sering kamu gunakan. Teks ini hanya tersimpan di akunmu dan bisa diperbarui kapan saja."
        onClose={() => { if (!aiPromptBusy) setAiPromptOpen(false); }}
      >
        <form onSubmit={(event) => void saveAiPrompt(event)}>
          <label className="form-field">Teks prompt
            <textarea
              className="control ai-prompt-input"
              value={aiPromptDraft}
              onChange={(event) => setAiPromptDraft(event.target.value)}
              maxLength={10000}
              placeholder="Contoh: Bantu saya menyesuaikan CV ini dengan deskripsi lowongan berikut..."
              autoFocus
            />
          </label>
          <div className="ai-prompt-meta">{aiPromptDraft.length.toLocaleString("id-ID")} / 10.000 karakter</div>
          <div className="dialog-actions">
            <button className="button button-secondary" type="button" disabled={aiPromptBusy} onClick={() => setAiPromptOpen(false)}>Batal</button>
            <button className="button button-primary" type="submit" disabled={aiPromptBusy}>
              {aiPromptBusy ? "Menyimpan..." : aiPrompt ? "Perbarui prompt" : "Simpan prompt"}
            </button>
          </div>
        </form>
      </Modal>}
      {activeDiaryEntry && activeDiaryIndex !== null && <Modal
        title="Catatan harian"
        description={formatNoteDate(activeDiaryEntry.note_date)}
        onClose={() => setActiveDiaryIndex(null)}
      >
        <p className="daily-diary-popup-text">{activeDiaryEntry.note}</p>
        <div className="dialog-actions daily-diary-popup-actions">
          {diaryRangeEntries.length > 1 && <>
            <button
              className="button button-secondary"
              type="button"
              disabled={activeDiaryIndex === 0}
              onClick={() => setActiveDiaryIndex((index) => Math.max(0, (index ?? 0) - 1))}
            >
              Sebelumnya
            </button>
            <span>{activeDiaryIndex + 1} / {diaryRangeEntries.length}</span>
            <button
              className="button button-secondary"
              type="button"
              disabled={activeDiaryIndex >= diaryRangeEntries.length - 1}
              onClick={() => setActiveDiaryIndex((index) => Math.min(diaryRangeEntries.length - 1, (index ?? 0) + 1))}
            >
              Selanjutnya
            </button>
          </>}
        </div>
      </Modal>}
      {yesterdayNoteOpen && <Modal
        title="Catatan kemarin"
        description={dailyNotes ? formatNoteDate(dailyNotes.yesterdayDate) : undefined}
        onClose={() => setYesterdayNoteOpen(false)}
      >
        {yesterdayNoteLoading
          ? <p className="daily-diary-popup-text">Memuat catatan...</p>
          : yesterdayNoteError
            ? <p className="notice" role="alert">{yesterdayNoteError}</p>
            : yesterdayNote
              ? <p className="daily-diary-popup-text">{yesterdayNote.note}</p>
              : <p className="daily-note-empty">Belum ada catatan untuk kemarin.</p>}
      </Modal>}
      {accountDialog === "profile" && session && <Modal
        title="Edit profil"
        description="Perubahan username, email, dan kata sandi memerlukan verifikasi email."
        onClose={() => setAccountDialog(null)}
      >
        <form onSubmit={(event) => void requestAccountVerification(event)}>
          <fieldset className="account-form-fields" disabled={Boolean(pendingAccountUpdate) || accountBusy}>
            <label className="form-field">Username
              <input
                className="control"
                value={accountUsername}
                onChange={(event) => setAccountUsername(event.target.value)}
                required
                minLength={3}
                maxLength={32}
                pattern="[A-Za-z0-9._\-]+"
                autoComplete="username"
              />
            </label>
            <label className="form-field">Email untuk pemulihan
              <input
                className="control"
                type="email"
                value={accountEmail}
                onChange={(event) => setAccountEmail(event.target.value)}
                required
                maxLength={254}
                autoComplete="email"
              />
            </label>
            <label className="form-field">Kata sandi baru (opsional)
              <PasswordInput
                value={accountNewPassword}
                onChange={(event) => setAccountNewPassword(event.target.value)}
                minLength={6}
                maxLength={256}
                autoComplete="new-password"
              />
            </label>
            <span className="table-secondary">Kosongkan kata sandi jika tidak ingin mengubahnya. Minimal 6 karakter.</span>
          </fieldset>
          {!pendingAccountUpdate && <div className="dialog-actions">
            <button className="button button-primary" disabled={accountBusy}>
              {accountBusy ? "Mengirim kode..." : "Kirim kode verifikasi"}
            </button>
          </div>}
        </form>
        {pendingAccountUpdate && <form className="account-verification-form" onSubmit={(event) => void verifyAccountUpdate(event)}>
          <p className="table-secondary">
            Kode dikirim ke {pendingAccountUpdate.verificationEmail}.
            {pendingAccountUpdate.newEmailVerificationRequired && pendingAccountUpdate.newEmailVerification
              ? ` Kode kedua dikirim ke ${pendingAccountUpdate.newEmailVerification}.`
              : ""}
            {pendingAccountUpdate.passwordChangePending ? " Kata sandi baru juga akan disimpan." : ""}
          </p>
          <label className="form-field">Kode dari {pendingAccountUpdate.verificationLabel}
            <input
              className="control"
              value={verificationCode}
              onChange={(event) => setVerificationCode(event.target.value)}
              required
              inputMode="numeric"
              pattern="[0-9]{6}"
              maxLength={6}
              autoComplete="one-time-code"
            />
          </label>
          {pendingAccountUpdate.newEmailVerificationRequired && <label className="form-field">Kode dari email baru
            <input
              className="control"
              value={newEmailVerificationCode}
              onChange={(event) => setNewEmailVerificationCode(event.target.value)}
              required
              inputMode="numeric"
              pattern="[0-9]{6}"
              maxLength={6}
              autoComplete="one-time-code"
            />
          </label>}
          <p className="table-secondary">Kode berlaku selama 15 menit. Jika belum diterima, kirim ulang setelah satu menit.</p>
          <div className="dialog-actions">
            <button className="button button-secondary" type="button" onClick={() => void resendAccountVerification()} disabled={accountBusy}>
              Kirim ulang kode
            </button>
            <button className="button button-primary" disabled={accountBusy}>
              {accountBusy ? "Memverifikasi..." : "Verifikasi dan simpan"}
            </button>
          </div>
        </form>}
        {accountError && <p className="notice" role="alert">{accountError}</p>}
      </Modal>}
      {alert && <div className="alert" role="status">{alert}</div>}
    </div>
  );
}

function CompanyTable({
  companies,
  onOpen,
}: {
  companies: { name: string; location: string; count: number }[];
  onOpen: (company: string) => void;
}) {
  if (!companies.length) return <div className="empty-state">Perusahaan akan muncul setelah lowongan ditambahkan.</div>;
  return <div className="table-wrap"><table>
    <thead><tr><th>NO.</th><th>NAMA PERUSAHAAN</th><th>LOKASI</th><th>AKSI</th></tr></thead>
    <tbody>{companies.map((company, index) => <tr key={company.name}>
      <td>{String(index + 1).padStart(2, "0")}</td><td className="table-primary">{company.name}</td><td>{company.location}</td>
      <td><button className="small-button" onClick={() => onOpen(company.name)}>Lihat daftar lowongan <ChevronRight size={13} /></button></td>
    </tr>)}</tbody>
  </table></div>;
}
