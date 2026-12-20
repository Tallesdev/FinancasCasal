"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useChaveGuardada, useScope } from "./ScopeProvider";
import { useLucro } from "./useLucro";
import { guardar, lerGuardado } from "@/lib/guardado";
import { buscarInvestimentosDaEmpresa, type InvestimentosDaEmpresaGuardado } from "@/lib/telas";
import { lerPeso, montarCarteira, type LinhaDoAtivo } from "@/lib/investimentos";
import {
  Button,
  DeleteButton,
  EmptyState,
  ErrorNote,
  Field,
  Loading,
  OwnerTag,
  PageTitle,
  Sheet,
  Tag,
  inputClass,
} from "./ui";
import { formatDate, money, toISODate } from "@/lib/format";
import { ASSET_TYPES } from "@/lib/palette";
import type { Investment, InvestmentAsset } from "@/lib/types";

type RascunhoAtivo = { id: string | null; name: string; category: string; target_pct: string };
type RascunhoAporte = { id: string | null; asset_id: string; amount: string; start_date: string; notes: string };

const pct = (v: number) => `${String(Math.round(v * 100) / 100).replace(".", ",")}%`;

/** Quantos aportes a lista mostra antes do "Ver todos". */
const APORTES_NA_TELA = 15;

/**
 * Investimentos da empresa (C47): onde a reserva do lucro está aplicada.
 *
 * - A meta é a reserva (households.reserve_pct, hoje 10% do lucro).
 * - Cada ativo tem um peso na carteira; a tela compara meta × realizado.
 * - Os ativos são da empresa (os dois sócios mexem); o aporte é de quem
 *   lançou, como os gastos.
 * - Aporte não diminui o lucro: sai da reserva, que já foi separada.
 */
export function InvestimentosDaEmpresa() {
  const supabase = useMemo(() => createClient(), []);
  const { me, members, scope } = useScope();
  const ids = useMemo(() => members.map((m) => m.id), [members]);
  const hoje = useMemo(() => toISODate(new Date()), []);
  const lucro = useLucro(Number(hoje.slice(0, 4)));

  const chave = useChaveGuardada("investimentos-empresa");
  const [dados, setDados] = useState<InvestimentosDaEmpresaGuardado | null>(
    () => lerGuardado<InvestimentosDaEmpresaGuardado>(chave) ?? null
  );
  const [loading, setLoading] = useState(!dados);
  const [error, setError] = useState<string | null>(null);
  const [ativo, setAtivo] = useState<RascunhoAtivo | null>(null);
  const [aporte, setAporte] = useState<RascunhoAporte | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [verArquivados, setVerArquivados] = useState(false);
  const [verTodos, setVerTodos] = useState(false);

  const load = useCallback(async () => {
    const guardado = lerGuardado<InvestimentosDaEmpresaGuardado>(chave);
    if (guardado) {
      setDados(guardado);
      setLoading(false);
    }
    const novos = await buscarInvestimentosDaEmpresa(supabase, hoje);
    if (!novos) setError("Não deu para carregar os investimentos.");
    else {
      setError(null);
      setDados(novos);
      guardar(chave, novos);
    }
    setLoading(false);
  }, [supabase, chave, hoje]);

  useEffect(() => {
    load();
  }, [load]);

  const ativos = useMemo(() => dados?.ativos ?? [], [dados]);
  const pronto = dados ? dados.ativos !== null : true;
  const aportes = useMemo(
    () => (dados?.investments ?? []).filter((i) => ids.includes(i.user_id)),
    [dados, ids]
  );
  const ativoPorId = useMemo(() => new Map(ativos.map((a) => [a.id, a])), [ativos]);
  const comAporte = useMemo(() => new Set(aportes.map((a) => a.asset_id).filter(Boolean)), [aportes]);
  const porId = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);

  const carteira = useMemo(
    () =>
      montarCarteira(ativos, aportes, dados?.ocorrencias ?? [], lucro.reservaAcumulada ?? 0, ids),
    [ativos, aportes, dados, lucro.reservaAcumulada, ids]
  );
  const arquivadosSemDinheiro = ativos.filter(
    (a) => a.archived && !carteira.ativos.some((l) => l.ativo.id === a.id)
  );

  // ------------------------------------------------------------ ativos

  function editarAtivo(a: InvestmentAsset | null) {
    setFormError(null);
    setAtivo(
      a
        ? { id: a.id, name: a.name, category: a.category, target_pct: String(Number(a.target_pct)) }
        : { id: null, name: "", category: "Renda fixa", target_pct: "" }
    );
  }

  async function salvarAtivo() {
    if (!ativo) return;
    const name = ativo.name.trim();
    const peso = lerPeso(ativo.target_pct);
    if (!name) return setFormError("Dê um nome ao ativo.");
    if (peso === null) return setFormError("O peso vai de 0% a 100%.");
    const payload = { name, category: ativo.category, target_pct: peso };
    setSaving(true);
    setFormError(null);
    const { error: e } = ativo.id
      ? await supabase.from("investment_assets").update(payload).eq("id", ativo.id)
      : await supabase.from("investment_assets").insert(payload);
    setSaving(false);
    if (e) {
      return setFormError(
        e.code === "23505" ? "Já existe um ativo com esse nome." : "Não deu para salvar. Confira os campos."
      );
    }
    setAtivo(null);
    load();
  }

  async function arquivar(a: InvestmentAsset, archived: boolean) {
    await supabase.from("investment_assets").update({ archived }).eq("id", a.id);
    load();
  }

  async function apagarAtivo(id: string) {
    await supabase.from("investment_assets").delete().eq("id", id);
    setAtivo(null);
    load();
  }

  // ----------------------------------------------------------- aportes

  const emUso = ativos.filter((a) => !a.archived);

  function editarAporte(i: Investment | null) {
    setFormError(null);
    setAporte(
      i
        ? {
            id: i.id,
            asset_id: i.asset_id ?? "",
            amount: String(i.amount),
            start_date: i.start_date.slice(0, 10),
            notes: i.notes ?? "",
          }
        : { id: null, asset_id: emUso[0]?.id ?? "", amount: "", start_date: hoje, notes: "" }
    );
  }

  async function salvarAporte() {
    if (!aporte) return;
    const destino = ativoPorId.get(aporte.asset_id);
    const amount = Number(aporte.amount.replace(",", "."));
    if (!destino) return setFormError("Escolha onde o dinheiro foi investido.");
    if (!Number.isFinite(amount) || amount <= 0) return setFormError("Informe um valor maior que zero.");
    if (!aporte.start_date) return setFormError("Escolha a data.");
    // Nome e tipo vão junto como cópia: o resto do app (relatórios, janela
    // do cartão) lê daqui. A tela mostra o nome atual do ativo pelo id.
    const payload = {
      asset_id: destino.id,
      name: destino.name,
      asset_type: destino.category,
      amount,
      start_date: aporte.start_date,
      notes: aporte.notes.trim() || null,
    };
    setSaving(true);
    setFormError(null);
    const { error: e } = aporte.id
      ? await supabase.from("investments").update(payload).eq("id", aporte.id)
      : await supabase.from("investments").insert({ ...payload, kind: "one_time" });
    setSaving(false);
    if (e) return setFormError("Não deu para salvar. Confira os campos.");
    setAporte(null);
    load();
  }

  async function apagarAporte(id: string) {
    await supabase.from("investments").delete().eq("id", id);
    load();
  }

  const listaDeAportes = verTodos ? aportes : aportes.slice(0, APORTES_NA_TELA);
  const carregando = loading || lucro.loading;

  return (
    <div className="flex flex-col gap-6">
      <PageTitle
        title="Investimentos"
        description="Onde a reserva da empresa está aplicada."
        action={
          pronto && emUso.length > 0 ? <Button onClick={() => editarAporte(null)}>Novo aporte</Button> : undefined
        }
      />

      {error && <ErrorNote>{error}</ErrorNote>}
      {!pronto && (
        <ErrorNote>
          Os ativos ainda não estão ligados no banco (migração 026). A reserva e o total investido
          aparecem; cadastrar ativo e lançar aporte por ativo, só depois dela.
        </ErrorNote>
      )}

      {carregando ? (
        <Loading />
      ) : (
        <>
          {/* A reserva: a meta de investimento. */}
          <div className="card flex flex-col gap-3 px-4 py-4">
            <p className="text-sm text-[var(--color-text-faint)]">
              Reserva da empresa ({pct(lucro.reservaPct)} do lucro)
            </p>
            <dl className="grid grid-cols-3 gap-2 text-xs text-[var(--color-text-faint)]">
              <div>
                <dt>Reserva acumulada</dt>
                <dd className="money mt-0.5 text-sm font-semibold text-[var(--color-text)]">
                  {money(carteira.reserva)}
                </dd>
              </div>
              <div>
                <dt>Já investido</dt>
                <dd className="money mt-0.5 text-sm font-semibold text-[var(--color-invest)]">
                  {money(carteira.investido)}
                </dd>
              </div>
              <div>
                <dt>{carteira.faltaInvestir < 0 ? "Investiu além" : "Falta investir"}</dt>
                <dd
                  className="money mt-0.5 text-sm font-semibold"
                  style={{ color: carteira.faltaInvestir > 0 ? "var(--color-in)" : "var(--color-text)" }}
                >
                  {money(Math.abs(carteira.faltaInvestir))}
                </dd>
              </div>
            </dl>
            <p className="text-xs text-[var(--color-text-faint)]">
              A reserva é {pct(lucro.reservaPct)} do lucro de cada mês, somada desde o começo. Aporte não
              diminui o lucro: sai dela. O percentual muda em{" "}
              <Link href="/ajustes" className="underline">
                Ajustes
              </Link>
              .
            </p>
          </div>

          {/* A carteira: meta × realizado por ativo. */}
          {pronto && (
            <section className="flex flex-col gap-2">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--color-text-faint)]">
                  Carteira
                </h2>
                <Button variant="ghost" className="px-3 py-1.5 text-xs" onClick={() => editarAtivo(null)}>
                  Novo ativo
                </Button>
              </div>
              {carteira.somaMetas !== 100 && emUso.length > 0 && (
                <p className="rounded-lg border border-[var(--color-line)] bg-[var(--color-surface-2)] px-3.5 py-2.5 text-xs text-[var(--color-text-dim)]">
                  Os pesos dos ativos somam {pct(carteira.somaMetas)}. O ideal é 100%: ajuste em
                  &ldquo;Editar&rdquo;.
                </p>
              )}
              {carteira.ativos.length === 0 ? (
                <EmptyState
                  title="Nenhum ativo"
                  description="Cadastre onde a empresa investe (CDB, Tesouro…) e o peso de cada um na carteira."
                  action={<Button onClick={() => editarAtivo(null)}>Novo ativo</Button>}
                />
              ) : (
                <ul className="flex flex-col gap-2">
                  {carteira.ativos.map((linha) => (
                    <LinhaAtivo
                      key={linha.ativo.id}
                      linha={linha}
                      onEditar={() => editarAtivo(linha.ativo)}
                      onReativar={() => arquivar(linha.ativo, false)}
                    />
                  ))}
                </ul>
              )}
              {carteira.semAtivo.length > 0 && (
                <div className="card flex flex-col gap-1.5 px-4 py-3 text-sm">
                  <p className="text-xs text-[var(--color-text-faint)]">
                    Aportes sem ativo (lançados antes desta tela). Editar o aporte e escolher o ativo
                    passa ele pra carteira.
                  </p>
                  {carteira.semAtivo.map((s) => (
                    <p key={s.nome} className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 truncate">{s.nome}</span>
                      <span className="money shrink-0 font-semibold">{money(s.investido)}</span>
                    </p>
                  ))}
                </div>
              )}
              {arquivadosSemDinheiro.length > 0 && (
                <button
                  type="button"
                  className="self-start text-xs text-[var(--color-text-faint)] underline"
                  onClick={() => setVerArquivados(!verArquivados)}
                >
                  {verArquivados ? "Esconder arquivados" : `Arquivados (${arquivadosSemDinheiro.length})`}
                </button>
              )}
              {verArquivados &&
                arquivadosSemDinheiro.map((a) => (
                  <div key={a.id} className="card flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                    <span className="min-w-0 truncate text-[var(--color-text-dim)]">{a.name}</span>
                    <Button variant="quiet" className="px-2 py-0.5 text-xs" onClick={() => arquivar(a, false)}>
                      Reativar
                    </Button>
                  </div>
                ))}
            </section>
          )}

          {/* Os aportes: de quem lançou, como os gastos. */}
          <section className="flex flex-col gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--color-text-faint)]">
              Aportes
            </h2>
            {aportes.length === 0 ? (
              <p className="text-sm text-[var(--color-text-dim)]">
                Nenhum aporte ainda.{pronto && emUso.length > 0 ? " Use “Novo aporte” quando aplicar a reserva." : ""}
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {listaDeAportes.map((i) => {
                  const destino = i.asset_id ? ativoPorId.get(i.asset_id) : undefined;
                  const dono = porId.get(i.user_id);
                  const meu = i.user_id === me.id;
                  return (
                    <li key={i.id} className="card flex flex-col gap-1.5 px-4 py-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="line-clamp-2 break-words font-medium">{destino?.name ?? i.name}</p>
                          <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[var(--color-text-faint)]">
                            <Tag>{destino?.category ?? i.asset_type}</Tag>
                            {i.kind === "recurring" && <Tag>todo mês</Tag>}
                            <span>{formatDate(i.start_date)}</span>
                            {scope === "us" && dono && <OwnerTag name={dono.display_name} color={dono.color} />}
                          </p>
                          {i.notes && <p className="mt-1 text-xs text-[var(--color-text-faint)]">{i.notes}</p>}
                        </div>
                        <span className="money shrink-0 font-semibold text-[var(--color-invest)]">
                          {money(i.amount)}
                        </span>
                      </div>
                      {meu && (
                        <span className="-mb-1 flex items-center justify-end gap-1">
                          {pronto && (
                            <Button variant="quiet" className="px-2 py-0.5 text-xs" onClick={() => editarAporte(i)}>
                              Editar
                            </Button>
                          )}
                          <DeleteButton onConfirm={() => apagarAporte(i.id)} />
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {aportes.length > APORTES_NA_TELA && (
              <button
                type="button"
                className="self-start text-xs text-[var(--color-text-faint)] underline"
                onClick={() => setVerTodos(!verTodos)}
              >
                {verTodos ? "Ver menos" : `Ver todos (${aportes.length})`}
              </button>
            )}
          </section>
        </>
      )}

      {ativo && (
        <Sheet title={ativo.id ? "Editar ativo" : "Novo ativo"} onClose={() => setAtivo(null)}>
          <div className="flex flex-col gap-4">
            <Field label="Nome" hint="Mudar o nome não mexe nos aportes já feitos.">
              <input
                className={inputClass}
                value={ativo.name}
                autoFocus={!ativo.id}
                placeholder="CDB do Inter, Tesouro Selic 2029…"
                onChange={(e) => setAtivo({ ...ativo, name: e.target.value })}
              />
            </Field>
            <Field label="Tipo">
              <select
                className={inputClass}
                value={ativo.category}
                onChange={(e) => setAtivo({ ...ativo, category: e.target.value })}
              >
                {[...new Set<string>([...ASSET_TYPES, ativo.category])].map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label="Peso na carteira (%)"
              hint="Quanto da reserva deve ir pra este ativo. Os pesos de todos devem somar 100%."
            >
              <input
                className={`${inputClass} money`}
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                max="100"
                placeholder="0"
                value={ativo.target_pct}
                onChange={(e) => setAtivo({ ...ativo, target_pct: e.target.value })}
              />
            </Field>

            {formError && <ErrorNote>{formError}</ErrorNote>}

            <div className="mt-2 flex gap-2">
              <Button onClick={salvarAtivo} disabled={saving} className="flex-1">
                {saving ? "Salvando…" : "Salvar ativo"}
              </Button>
              <Button variant="ghost" onClick={() => setAtivo(null)}>
                Cancelar
              </Button>
            </div>

            {ativo.id && (
              <div className="flex items-center justify-between gap-3 border-t border-[var(--color-line)] pt-3 text-xs text-[var(--color-text-faint)]">
                {comAporte.has(ativo.id) ? (
                  <>
                    <span>Tem aportes: arquivar tira da carteira sem apagar o histórico.</span>
                    <Button
                      variant="ghost"
                      className="shrink-0 px-3 py-1.5 text-xs"
                      onClick={() => {
                        const a = ativoPorId.get(ativo.id!);
                        if (a) arquivar(a, true);
                        setAtivo(null);
                      }}
                    >
                      Arquivar
                    </Button>
                  </>
                ) : (
                  <>
                    <span>Sem aportes: pode apagar.</span>
                    <DeleteButton onConfirm={() => apagarAtivo(ativo.id!)} />
                  </>
                )}
              </div>
            )}
          </div>
        </Sheet>
      )}

      {aporte && (
        <Sheet title={aporte.id ? "Editar aporte" : "Novo aporte"} onClose={() => setAporte(null)}>
          <div className="flex flex-col gap-4">
            <Field label="Onde investiu">
              <select
                className={inputClass}
                value={aporte.asset_id}
                onChange={(e) => setAporte({ ...aporte, asset_id: e.target.value })}
              >
                {!aporte.asset_id && <option value="">Escolha o ativo</option>}
                {ativos
                  .filter((a) => !a.archived || a.id === aporte.asset_id)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                      {a.archived ? " (arquivado)" : ""}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="Valor">
              <input
                className={`${inputClass} money`}
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                placeholder="0,00"
                autoFocus={!aporte.id}
                value={aporte.amount}
                onChange={(e) => setAporte({ ...aporte, amount: e.target.value })}
              />
            </Field>
            <Field label="Data">
              <input
                className={inputClass}
                type="date"
                value={aporte.start_date}
                onChange={(e) => setAporte({ ...aporte, start_date: e.target.value })}
              />
            </Field>
            <Field label="Observação" hint="Opcional">
              <input
                className={inputClass}
                value={aporte.notes}
                onChange={(e) => setAporte({ ...aporte, notes: e.target.value })}
              />
            </Field>

            {formError && <ErrorNote>{formError}</ErrorNote>}

            <div className="mt-2 flex gap-2">
              <Button onClick={salvarAporte} disabled={saving} className="flex-1">
                {saving ? "Salvando…" : "Salvar aporte"}
              </Button>
              <Button variant="ghost" onClick={() => setAporte(null)}>
                Cancelar
              </Button>
            </div>
          </div>
        </Sheet>
      )}
    </div>
  );
}

/** Um ativo na carteira: quanto tem, a meta e a barra realizado × meta. */
function LinhaAtivo({
  linha,
  onEditar,
  onReativar,
}: {
  linha: LinhaDoAtivo;
  onEditar: () => void;
  onReativar: () => void;
}) {
  const { ativo, investido, pctReal, meta, falta } = linha;
  const alvo = Number(ativo.target_pct);
  return (
    <li className={`card flex flex-col gap-2 px-4 py-3 ${ativo.archived ? "opacity-70" : ""}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="line-clamp-2 break-words font-medium">{ativo.name}</p>
          <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[var(--color-text-faint)]">
            <Tag>{ativo.category}</Tag>
            {ativo.archived && <Tag>arquivado</Tag>}
          </p>
        </div>
        <span className="money shrink-0 font-semibold text-[var(--color-invest)]">{money(investido)}</span>
      </div>

      {/* A barra é o % da carteira; o risco é a meta. */}
      <div className="relative h-1.5 w-full rounded-full bg-[var(--color-surface-2)]" aria-hidden="true">
        <div
          className="h-full rounded-full"
          style={{ width: `${Math.min(pctReal, 100)}%`, background: "var(--color-invest)" }}
        />
        {!ativo.archived && alvo > 0 && (
          <div
            className="absolute -top-1 h-3.5 w-0.5 rounded bg-[var(--color-text-dim)]"
            style={{ left: `calc(${Math.min(alvo, 100)}% - 1px)` }}
          />
        )}
      </div>

      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs text-[var(--color-text-faint)]">
        <span>
          {pct(pctReal)} da carteira{ativo.archived ? "" : ` · meta ${pct(alvo)}`}
        </span>
        {!ativo.archived && meta > 0 && (
          <span className={falta > 0 ? "text-[var(--color-in)]" : undefined}>
            {falta > 0.004
              ? `falta ${money(falta)} pra meta`
              : falta < -0.004
                ? `${money(-falta)} acima da meta`
                : "na meta"}
          </span>
        )}
      </div>

      <span className="-mb-1 flex items-center justify-end gap-1">
        {ativo.archived ? (
          <Button variant="quiet" className="px-2 py-0.5 text-xs" onClick={onReativar}>
            Reativar
          </Button>
        ) : (
          <Button variant="quiet" className="px-2 py-0.5 text-xs" onClick={onEditar}>
            Editar
          </Button>
        )}
      </span>
    </li>
  );
}
