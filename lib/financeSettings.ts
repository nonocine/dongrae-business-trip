// 회계 설정 — 서버 전용. 읽기는 요청마다 한 번(cache), 고치기는 관장·회계 직무, 바꾼 기록은 finance_settings_log.
import { cache } from "react";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import type { ApprovalMe } from "@/lib/approvalServer";
import {
  DEFAULT_FINANCE_SETTINGS,
  isOrgCode,
  isValidNoFormat,
  type FinanceSettings,
  type OrgCode,
  type OrgUnitRow,
  type TransferLevelKey,
} from "@/lib/financeSettings.shared";

export * from "@/lib/financeSettings.shared";

type Raw = Record<string, unknown>;
const arr = (v: unknown): string[] => (Array.isArray(v) ? v.map(String).filter(Boolean) : []);

export const loadFinanceSettings = cache(async (): Promise<FinanceSettings> => {
  const { data, error } = await supabaseAdmin.from("finance_settings").select("*").eq("id", 1).maybeSingle();
  if (error || !data) return DEFAULT_FINANCE_SETTINGS;
  const r = data as Raw;
  const rules = (r.transfer_rules ?? {}) as Record<string, unknown>;
  return {
    payment_methods: arr(r.payment_methods).length ? arr(r.payment_methods) : DEFAULT_FINANCE_SETTINGS.payment_methods,
    budget_viewer_ranks: arr(r.budget_viewer_ranks),
    head_rank: String(r.head_rank ?? DEFAULT_FINANCE_SETTINGS.head_rank),
    exp_resolution_format: String(r.exp_resolution_format ?? DEFAULT_FINANCE_SETTINGS.exp_resolution_format),
    exp_payorder_format: String(r.exp_payorder_format ?? DEFAULT_FINANCE_SETTINGS.exp_payorder_format),
    rev_resolution_format: String(r.rev_resolution_format ?? DEFAULT_FINANCE_SETTINGS.rev_resolution_format),
    transfer_rules: {
      gwan: String(rules.gwan ?? DEFAULT_FINANCE_SETTINGS.transfer_rules.gwan),
      hang: String(rules.hang ?? DEFAULT_FINANCE_SETTINGS.transfer_rules.hang),
      mok: String(rules.mok ?? DEFAULT_FINANCE_SETTINGS.transfer_rules.mok),
      semok: String(rules.semok ?? DEFAULT_FINANCE_SETTINGS.transfer_rules.semok),
    },
    transfer_basis_required: arr(r.transfer_basis_required).filter((x): x is TransferLevelKey => ["gwan", "hang", "mok", "semok"].includes(x)),
    supplementary_note: String(r.supplementary_note ?? DEFAULT_FINANCE_SETTINGS.supplementary_note),
    updated_by: r.updated_by == null ? null : String(r.updated_by),
    updated_at: r.updated_at == null ? null : String(r.updated_at),
  };
});

export const loadOrgUnits = cache(async (): Promise<OrgUnitRow[]> => {
  const { data, error } = await supabaseAdmin.from("finance_org_units").select("*").order("sort_order").order("code");
  if (error || !data?.length)
    return [
      { code: "G1", name: "센터(일반회계)", short_name: "센터", settles_separately: false, department_keywords: [], is_active: true, sort_order: 1 },
      { code: "G3", name: "방과후아카데미(방카)", short_name: "방카", settles_separately: true, department_keywords: ["방과후"], is_active: true, sort_order: 2 },
    ];
  return (data as Raw[])
    .filter((u) => isOrgCode(u.code))
    .map((u) => ({
      code: u.code as OrgCode,
      name: String(u.name),
      short_name: String(u.short_name),
      settles_separately: !!u.settles_separately,
      department_keywords: arr(u.department_keywords),
      is_active: !!u.is_active,
      sort_order: Number(u.sort_order) || 0,
    }));
});

export async function activeOrgUnits() {
  return (await loadOrgUnits()).filter((u) => u.is_active);
}
export async function assertActiveOrg(code: unknown): Promise<OrgCode> {
  const units = await activeOrgUnits();
  const u = units.find((x) => x.code === code);
  if (!u) throw new Error("사용 중인 회계를 골라 주세요.");
  return u.code;
}
export async function orgName(code: string) {
  return (await loadOrgUnits()).find((u) => u.code === code)?.name ?? code;
}

// 직무를 가진 재직 직원(지출원·수입원)
export async function roleHolders(roleKey: string): Promise<{ id: string; name: string; rank: string | null }[]> {
  const { data: roles } = await supabaseAdmin.from("employee_roles").select("driver_id").eq("role_key", roleKey);
  const ids = ((roles ?? []) as Raw[]).map((r) => String(r.driver_id));
  if (!ids.length) return [];
  const { data } = await supabaseAdmin.from("drivers").select("id, name, rank").in("id", ids).eq("is_active", true).order("name");
  return ((data ?? []) as Raw[]).map((d) => ({ id: String(d.id), name: String(d.name), rank: d.rank == null ? null : String(d.rank) }));
}
export async function headId(): Promise<string | null> {
  const s = await loadFinanceSettings();
  const { data } = await supabaseAdmin.from("drivers").select("id").eq("rank", s.head_rank).eq("is_active", true).limit(1);
  return ((data ?? []) as Raw[])[0]?.id ? String(((data ?? []) as Raw[])[0].id) : null;
}

async function log(me: ApprovalMe, target: string, before: unknown, after: unknown) {
  await supabaseAdmin.from("finance_settings_log").insert({ target, before, after, changed_by_driver_id: me.driverId, changed_by_name: me.name });
}

export type SettingsInput = Omit<FinanceSettings, "updated_by" | "updated_at">;
export async function saveFinanceSettings(me: ApprovalMe, input: SettingsInput) {
  const clean = (xs: string[], max: number) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))].slice(0, max).map((x) => x.slice(0, 30));
  const payment_methods = clean(input.payment_methods, 20);
  if (!payment_methods.length) throw new Error("결제방법을 하나 이상 적어 주세요.");
  for (const [k, f] of [
    ["지출결의 번호", input.exp_resolution_format],
    ["지급명령 번호", input.exp_payorder_format],
    ["수입결의 번호", input.rev_resolution_format],
  ] as const)
    if (!isValidNoFormat(f)) throw new Error(`${k} 모양에 {n}(번호)이 있어야 합니다(40자 이내).`);
  if (!input.head_rank.trim()) throw new Error("기관장 직급을 적어 주세요.");
  const row = {
    payment_methods,
    budget_viewer_ranks: clean(input.budget_viewer_ranks, 10),
    head_rank: input.head_rank.trim().slice(0, 20),
    exp_resolution_format: input.exp_resolution_format.trim(),
    exp_payorder_format: input.exp_payorder_format.trim(),
    rev_resolution_format: input.rev_resolution_format.trim(),
    transfer_rules: {
      gwan: input.transfer_rules.gwan.trim().slice(0, 200),
      hang: input.transfer_rules.hang.trim().slice(0, 200),
      mok: input.transfer_rules.mok.trim().slice(0, 200),
      semok: input.transfer_rules.semok.trim().slice(0, 200),
    },
    transfer_basis_required: input.transfer_basis_required.filter((x) => ["gwan", "hang", "mok", "semok"].includes(x)),
    supplementary_note: input.supplementary_note.trim().slice(0, 300),
    updated_by: me.name,
    updated_at: new Date().toISOString(),
  };
  const before = await loadFinanceSettings();
  const { error } = await supabaseAdmin.from("finance_settings").update(row).eq("id", 1);
  if (error) throw new Error(error.message);
  await log(me, "settings", before, row);
}

export async function saveOrgUnit(me: ApprovalMe, input: OrgUnitRow) {
  if (!isOrgCode(input.code)) throw new Error("회계 코드가 올바르지 않습니다.");
  const name = input.name.trim().slice(0, 40);
  const short = input.short_name.trim().slice(0, 10);
  if (!name || !short) throw new Error("회계 이름과 짧은 이름을 적어 주세요.");
  const units = await loadOrgUnits();
  if (!input.is_active && units.filter((u) => u.is_active && u.code !== input.code).length === 0) throw new Error("사용 중인 회계가 하나는 있어야 합니다.");
  const row = {
    code: input.code,
    name,
    short_name: short,
    settles_separately: input.settles_separately,
    department_keywords: [...new Set(input.department_keywords.map((k) => k.trim()).filter(Boolean))].slice(0, 10),
    is_active: input.is_active,
    sort_order: Math.trunc(input.sort_order) || 0,
    updated_at: new Date().toISOString(),
  };
  const before = units.find((u) => u.code === input.code) ?? null;
  const { error } = await supabaseAdmin.from("finance_org_units").upsert(row, { onConflict: "code" });
  if (error) throw new Error(error.message);
  await log(me, `org_unit:${input.code}`, before, row);
}

export async function listSettingsLog(limit = 30) {
  const { data } = await supabaseAdmin.from("finance_settings_log").select("target, changed_by_name, changed_at").order("changed_at", { ascending: false }).limit(limit);
  return ((data ?? []) as Raw[]).map((r) => ({ target: String(r.target), by: r.changed_by_name == null ? "" : String(r.changed_by_name), at: String(r.changed_at) }));
}
