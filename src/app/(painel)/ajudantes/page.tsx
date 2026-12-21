"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useChaveGuardada, useScope } from "@/components/ScopeProvider";
import { guardar, lerGuardado } from "@/lib/guardado";
import { buscarAjudantes, type AjudantesGuardado } from "@/lib/telas";
import {
  cicloDe,
  cicloVizinho,
  diariaDe,
  resumoDoCiclo,
  valorDoDia,
  type Ciclo,
  type ResumoDoAjudante,
} from "@/lib/ajudantes";
import { SegmentedField } from "@/components/form/Field";
import {
  Button,
  DeleteButton,
  EmptyState,
  ErrorNote,
  Field,
  Loading,
  PageTitle,
  Sheet,
  Tag,
  inputClass,
} from "@/components/ui";
import { formatDate, money, toISODate } from "@/lib/format";
import { PAYMENT_METHOD_LABEL, SAI_DE_CONTA, type Helper, type HelperDay, type PaymentMethod } from "@/lib/types";

type RascunhoDia = {
  id: string | null;
  helper_id: string;
  work_date: string;
  kind: HelperDay["kind"];
  amount: string;
  /** Valor digitado na mão: aí trocar o tipo não recalcula. */
  mexido: boolean;
  description: string;
};
type RascunhoAjudante = { id: string | null; name: string; document: string; pix: string; day_rate: string };
type RascunhoPagamento = { linha: ResumoDoAjudante; paid_on: string; forma: PaymentMethod; conta: string };

const FORMAS: PaymentMethod[] = ["pix", "cash", "boleto", "check"];
const TIPO: Record<HelperDay["kind"], string> = { full: "Diária", half: "Meia diária" };
const curta = (iso: string) => formatDate(iso).slice(0, 5);
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/**
 * Ajudantes (C48). Só empresa.
 * Os dias são lançados no ciclo aberto (do dia 5 até o dia 4 seguinte); no
 * dia do pagamento a empresa imprime o recibo, o ajudante assina e alguém
 * marca como pago — o que vira um gasto em Gastos (categoria Ajudantes).
 */
export default function AjudantesPage() {
  const supabase = useMemo(() => createClient(), []);
  const { empresa, household } = useScope();
  const hoje = useMemo(() => toISODate(new Date()), []);

  // O ciclo sai do dia do pagamento, que só vem do banco: até lá, dia 5.
  const [diaDoPagamento, setDiaDoPagamento] = useState(5);
  const [ciclo, setCiclo] = useState<Ciclo>(() => cicloDe(hoje, 5));

  const chave = useChaveGuardada("ajudantes", ciclo.inicio);
  const [dados, setDados] = useState<AjudantesGuardado | null>(() => lerGuardado<AjudantesGuardado>(chave) ?? null);
  const [loading, setLoading] = useState(!dados);
  const [error, setError] = useState<string | null>(null);
  const [dia, setDia] = useState<RascunhoDia | null>(null);
  const [ajudante, setAjudante] = useState<RascunhoAjudante | null>(null);
  const [pagamento, setPagamento] = useState<RascunhoPagamento | null>(null);
  const [config, setConfig] = useState<{ diaria: string; dia: string; nome: string; cnpj: string } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [verCadastro, setVerCadastro] = useState(false);
  const [testando, setTestando] = useState(false);
  const [resultadoTeste, setResultadoTeste] = useState<string | null>(null);
  // "Hoje" é o do celular: no servidor (UTC) já pode ser amanhã à noite,
  // e o ciclo e o "pagamento é hoje" mudam (mesmo caso da agenda, C46).
  const [montado, setMontado] = useState(false);
  useEffect(() => setMontado(true), []);

  const load = useCallback(async () => {
    const guardado = lerGuardado<AjudantesGuardado>(chave);
    if (guardado) {
      setDados(guardado);
      setLoading(false);
    } else {
      setDados(null);
      setLoading(true);
    }
    const novos = await buscarAjudantes(supabase, ciclo.inicio, ciclo.fim);
    if (!novos) setError("Não deu para carregar os ajudantes.");
    else {
      setError(null);
      setDados(novos);
      guardar(chave, novos);
      // Mudou o dia do pagamento (ou é a primeira carga): refaz o ciclo.
      if (novos.pronto && novos.diaDoPagamento !== diaDoPagamento) {
        setDiaDoPagamento(novos.diaDoPagamento);
        setCiclo(cicloDe(ciclo.inicio === cicloDe(hoje, diaDoPagamento).inicio ? hoje : ciclo.inicio, novos.diaDoPagamento));
      }
    }
    setLoading(false);
  }, [supabase, chave, ciclo, diaDoPagamento, hoje]);

  useEffect(() => {
    if (empresa) load();
  }, [load, empresa]);

  const ajudantes = useMemo(() => dados?.ajudantes ?? [], [dados]);
  const ativos = ajudantes.filter((a) => a.active);
  const porId = useMemo(() => new Map(ajudantes.map((a) => [a.id, a])), [ajudantes]);
  const diaria = dados?.diaria ?? 150;
  const resumo = useMemo(
    () => resumoDoCiclo(ciclo, ajudantes, dados?.dias ?? [], dados?.pagamentos ?? []),
    [ciclo, ajudantes, dados]
  );
  const aberto = hoje <= ciclo.fim;
  const atual = ciclo.inicio === cicloDe(hoje, diaDoPagamento).inicio;

  if (!empresa) {
    return (
      <div className="flex flex-col gap-6">
        <PageTitle title="Ajudantes" />
        <EmptyState title="Só no modo empresa" description="O controle de diárias é da empresa." />
      </div>
    );
  }

  if (!montado) {
    return (
      <div className="flex flex-col gap-5">
        <PageTitle title="Ajudantes" />
        <Loading />
      </div>
    );
  }

  // ------------------------------------------------------------- dias

  function novoDia() {
    const primeiro = ativos[0];
    const data = hoje >= ciclo.inicio && hoje <= ciclo.fim ? hoje : ciclo.inicio;
    setFormError(null);
    setDia({
      id: null,
      helper_id: primeiro?.id ?? "",
      work_date: data,
      kind: "full",
      amount: String(valorDoDia("full", diariaDe(primeiro, diaria))),
      mexido: false,
      description: "",
    });
  }

  function editarDia(d: HelperDay) {
    setFormError(null);
    const sugerido = valorDoDia(d.kind, diariaDe(porId.get(d.helper_id), diaria));
    setDia({
      id: d.id,
      helper_id: d.helper_id,
      work_date: d.work_date,
      kind: d.kind,
      amount: String(Number(d.amount)),
      mexido: Number(d.amount) !== sugerido,
      description: d.description ?? "",
    });
  }

  /** Troca ajudante ou tipo: o valor acompanha, se não foi digitado na mão. */
  function mudarDia(patch: Partial<RascunhoDia>) {
    if (!dia) return;
    const novo = { ...dia, ...patch };
    if (!novo.mexido) novo.amount = String(valorDoDia(novo.kind, diariaDe(porId.get(novo.helper_id), diaria)));
    setDia(novo);
  }

  async function salvarDia() {
    if (!dia) return;
    const amount = Number(dia.amount.replace(",", "."));
    if (!porId.has(dia.helper_id)) return setFormError("Escolha o ajudante.");
    if (!dia.work_date) return setFormError("Escolha o dia.");
    if (!Number.isFinite(amount) || amount <= 0) return setFormError("Informe um valor maior que zero.");
    const payload = {
      helper_id: dia.helper_id,
      work_date: dia.work_date,
      kind: dia.kind,
      amount,
      description: dia.description.trim() || null,
    };
    setSaving(true);
    setFormError(null);
    const { error: e } = dia.id
      ? await supabase.from("helper_days").update(payload).eq("id", dia.id)
      : await supabase.from("helper_days").insert(payload);
    setSaving(false);
    if (e) return setFormError(e.message.includes("já foi pago") ? e.message : "Não deu para salvar. Confira os campos.");
    setDia(null);
    // Lançou num dia de outro ciclo: vai pra ele, pra ver onde ficou.
    const destino = cicloDe(payload.work_date, diaDoPagamento);
    if (destino.inicio !== ciclo.inicio) setCiclo(destino);
    else load();
  }

  async function apagarDia(id: string) {
    const { error: e } = await supabase.from("helper_days").delete().eq("id", id);
    if (e) setError(e.message.includes("já foi pago") ? e.message : "Não deu para apagar.");
    load();
  }

  // --------------------------------------------------------- ajudantes

  function editarAjudante(a: Helper | null) {
    setFormError(null);
    setAjudante(
      a
        ? { id: a.id, name: a.name, document: a.document ?? "", pix: a.pix ?? "", day_rate: a.day_rate ? String(a.day_rate) : "" }
        : { id: null, name: "", document: "", pix: "", day_rate: "" }
    );
  }

  async function salvarAjudante() {
    if (!ajudante) return;
    const name = ajudante.name.trim();
    const bruto = ajudante.day_rate.trim().replace(",", ".");
    const day_rate = bruto ? Number(bruto) : null;
    if (!name) return setFormError("Dê o nome do ajudante.");
    if (day_rate !== null && (!Number.isFinite(day_rate) || day_rate <= 0))
      return setFormError("A diária própria precisa ser maior que zero (ou vazia).");
    const payload = { name, document: ajudante.document.trim() || null, pix: ajudante.pix.trim() || null, day_rate };
    setSaving(true);
    setFormError(null);
    const { data, error: e } = ajudante.id
      ? await supabase.from("helpers").update(payload).eq("id", ajudante.id).select().single()
      : await supabase.from("helpers").insert(payload).select().single();
    setSaving(false);
    if (e)
      return setFormError(e.code === "23505" ? "Já tem um ajudante com esse nome." : "Não deu para salvar. Confira os campos.");
    setAjudante(null);
    // Veio do "Lançar dia" sem ajudante: já escolhe o novo.
    if (dia && !dia.helper_id && data) mudarDia({ helper_id: (data as Helper).id });
    load();
  }

  async function ativar(a: Helper, active: boolean) {
    await supabase.from("helpers").update({ active }).eq("id", a.id);
    setAjudante(null);
    load();
  }

  async function apagarAjudante(id: string) {
    const { error: e } = await supabase.from("helpers").delete().eq("id", id);
    if (e) setFormError("Ele tem dias lançados: desative em vez de apagar.");
    else {
      setAjudante(null);
      load();
    }
  }

  // ---------------------------------------------------------- pagamento

  async function pagar() {
    if (!pagamento) return;
    if (!pagamento.paid_on) return setFormError("Escolha a data do pagamento.");
    setSaving(true);
    setFormError(null);
    const { error: e } = await supabase.rpc("pagar_ciclo", {
      p_ajudante: pagamento.linha.ajudante.id,
      p_inicio: ciclo.inicio,
      p_fim: ciclo.fim,
      p_pago_em: pagamento.paid_on,
      p_forma: pagamento.forma,
      p_conta: SAI_DE_CONTA.includes(pagamento.forma) && pagamento.conta ? pagamento.conta : null,
    });
    setSaving(false);
    if (e) return setFormError(e.message || "Não deu para registrar o pagamento.");
    setPagamento(null);
    load();
  }

  async function desfazer(id: string) {
    const { error: e } = await supabase.rpc("desfazer_pagamento", { p_pagamento: id });
    if (e) setError("Não deu para desfazer o pagamento.");
    load();
  }

  /** Confere a chave do Resend: manda um e-mail só pra quem está logado. */
  async function testarEmail() {
    setTestando(true);
    setResultadoTeste(null);
    try {
      const r = await fetch("/api/avisos/teste", { method: "POST" });
      const corpo = (await r.json().catch(() => ({}))) as { para?: string; error?: string };
      setResultadoTeste(r.ok ? `Mandado pra ${corpo.para}. Confira a caixa de entrada (e o spam).` : corpo.error ?? "Não deu.");
    } catch {
      setResultadoTeste("Sem internet agora.");
    }
    setTestando(false);
  }

  async function salvarConfig() {
    if (!config) return;
    const valor = Number(config.diaria.replace(",", "."));
    const d = Number(config.dia);
    if (!Number.isFinite(valor) || valor <= 0) return setFormError("Informe o valor da diária.");
    if (!Number.isInteger(d) || d < 1 || d > 28) return setFormError("O dia do pagamento vai de 1 a 28.");
    setSaving(true);
    setFormError(null);
    const { error: e } = await supabase.rpc("definir_diarias", {
      p_valor: valor,
      p_dia: d,
      p_nome: config.nome.trim() || null,
      p_cnpj: config.cnpj.trim() || null,
    });
    setSaving(false);
    if (e) return setFormError(e.message || "Não deu para salvar.");
    setConfig(null);
    load();
  }

  // -------------------------------------------------------------- tela

  const pronto = dados?.pronto ?? true;
  const diasPorData = new Map<string, HelperDay[]>();
  for (const d of resumo.ajudantes.flatMap((l) => l.dias).sort((a, b) => b.work_date.localeCompare(a.work_date))) {
    diasPorData.set(d.work_date, [...(diasPorData.get(d.work_date) ?? []), d]);
  }
  const vence = !aberto && resumo.aPagar > 0;

  return (
    <div className="flex flex-col gap-5">
      <PageTitle
        title="Ajudantes"
        description="As diárias de quem ajuda nas obras, o recibo pra assinar e o pagamento de cada ciclo."
        action={pronto ? <Button onClick={novoDia}>Lançar dia</Button> : undefined}
      />

      {error && <ErrorNote>{error}</ErrorNote>}
      {!pronto && (
        <ErrorNote>
          Os ajudantes ainda não estão ligados no banco (migração 027). Rode a migração no Supabase e
          volte aqui.
        </ErrorNote>
      )}

      {/* O ciclo: mesmo seletor ‹ período › das outras telas. */}
      <div className="flex flex-col items-start gap-1">
        <div className="inline-flex items-center gap-1 rounded-full border border-[var(--color-line)] bg-[var(--color-surface-2)] p-1">
          <button
            type="button"
            aria-label="Ciclo anterior"
            onClick={() => setCiclo(cicloVizinho(ciclo, -1, diaDoPagamento))}
            className="rounded-full px-3 py-1.5 text-sm text-[var(--color-text-dim)] hover:text-[var(--color-text)]"
          >
            &lsaquo;
          </button>
          <span className="text-center text-sm font-medium">
            {formatDate(ciclo.inicio)} a {formatDate(ciclo.fim)}
          </span>
          <button
            type="button"
            aria-label="Próximo ciclo"
            onClick={() => setCiclo(cicloVizinho(ciclo, 1, diaDoPagamento))}
            className="rounded-full px-3 py-1.5 text-sm text-[var(--color-text-dim)] hover:text-[var(--color-text)]"
          >
            &rsaquo;
          </button>
        </div>
        <p className="px-3 text-xs text-[var(--color-text-faint)]">
          {atual ? "Ciclo aberto · " : ""}
          {ciclo.pagamento === hoje ? (
            <span className="font-medium text-[var(--color-out)]">Pagamento é hoje</span>
          ) : vence ? (
            <span className="font-medium text-[var(--color-out)]">Pagamento venceu em {formatDate(ciclo.pagamento)}</span>
          ) : (
            `Paga em ${formatDate(ciclo.pagamento)}`
          )}
        </p>
      </div>

      {loading ? (
        <Loading />
      ) : (
        <>
          {/* Resumo do ciclo. */}
          <div className="card flex flex-col gap-3 px-4 py-4">
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-sm text-[var(--color-text-faint)]">Total do ciclo</p>
              <p className="money text-xl font-semibold">{money(resumo.total)}</p>
            </div>
            <dl className="grid grid-cols-3 gap-2 text-xs text-[var(--color-text-faint)]">
              <div>
                <dt>{plural(resumo.diarias, "diária", "diárias")}</dt>
                <dd className="money mt-0.5 text-sm font-semibold text-[var(--color-text)]">
                  {money(resumo.subtotalDiarias)}
                </dd>
              </div>
              <div>
                <dt>{plural(resumo.meias, "meia diária", "meias diárias")}</dt>
                <dd className="money mt-0.5 text-sm font-semibold text-[var(--color-text)]">
                  {money(resumo.subtotalMeias)}
                </dd>
              </div>
              <div>
                <dt>{resumo.aPagar > 0 ? "Falta pagar" : "Pago"}</dt>
                <dd
                  className="money mt-0.5 text-sm font-semibold"
                  style={{ color: resumo.aPagar > 0 ? "var(--color-out)" : "var(--color-in)" }}
                >
                  {money(resumo.aPagar > 0 ? resumo.aPagar : resumo.pago)}
                </dd>
              </div>
            </dl>
            <p className="text-xs text-[var(--color-text-faint)]">
              Diária de {money(diaria)} e meia de {money(valorDoDia("half", diaria))}, paga todo dia{" "}
              {diaDoPagamento}.{" "}
              {pronto && (
                <button
                  type="button"
                  className="underline"
                  onClick={() => {
                    setFormError(null);
                    setConfig({
                      diaria: String(diaria),
                      dia: String(diaDoPagamento),
                      nome: dados?.nomeNoRecibo ?? "",
                      cnpj: dados?.cnpjNoRecibo ?? "",
                    });
                  }}
                >
                  Mudar
                </button>
              )}
            </p>
          </div>

          {/* Cada ajudante: o que fez no ciclo, o recibo e o pagamento. */}
          {resumo.ajudantes.length === 0 ? (
            pronto && (
              <EmptyState
                title="Nenhum dia lançado neste ciclo"
                description={
                  ativos.length
                    ? "Lance cada dia que um ajudante trabalhou: diária ou meia diária."
                    : "Cadastre o primeiro ajudante e lance os dias que ele trabalhou."
                }
                action={
                  ativos.length ? (
                    <Button onClick={novoDia}>Lançar dia</Button>
                  ) : (
                    <Button onClick={() => editarAjudante(null)}>Novo ajudante</Button>
                  )
                }
              />
            )
          ) : (
            <ul className="flex flex-col gap-2">
              {resumo.ajudantes.map((linha) => (
                <li key={linha.ajudante.id} className="card flex flex-col gap-1.5 px-4 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="line-clamp-2 break-words font-medium">{linha.ajudante.name}</p>
                      <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[var(--color-text-faint)]">
                        {linha.diarias > 0 && <span>{plural(linha.diarias, "diária", "diárias")}</span>}
                        {linha.meias > 0 && <span>{plural(linha.meias, "meia", "meias")}</span>}
                        {linha.pagamento ? (
                          <Tag>pago em {formatDate(linha.pagamento.paid_on)}</Tag>
                        ) : (
                          <Tag>a pagar</Tag>
                        )}
                      </p>
                      {linha.pagamento && linha.aPagar > 0 && (
                        <p className="mt-1 text-xs text-[var(--color-out)]">
                          {money(linha.aPagar)} lançado depois do pagamento.
                        </p>
                      )}
                    </div>
                    <span className="money shrink-0 font-semibold">{money(linha.total)}</span>
                  </div>
                  <span className="-mb-1 flex flex-wrap items-center justify-end gap-1">
                    <Link
                      href={`/ajudantes/recibo?ajudante=${linha.ajudante.id}&inicio=${ciclo.inicio}`}
                      className="rounded-lg px-2 py-0.5 text-xs font-medium text-[var(--color-text-dim)] hover:text-[var(--color-text)]"
                    >
                      Recibo
                    </Link>
                    {linha.pagamento ? (
                      <DeleteButton onConfirm={() => desfazer(linha.pagamento!.id)} label="Desfazer pagamento" />
                    ) : (
                      <Button
                        variant="ghost"
                        className="px-2.5 py-1 text-xs"
                        onClick={() => {
                          setFormError(null);
                          setPagamento({ linha, paid_on: hoje, forma: "pix", conta: "" });
                        }}
                      >
                        Pagar
                      </Button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {/* Os dias do ciclo, do mais novo pro mais antigo. */}
          {diasPorData.size > 0 && (
            <section className="flex flex-col gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--color-text-faint)]">
                Dias do ciclo
              </h2>
              <ul className="flex flex-col gap-1.5">
                {[...diasPorData].map(([data, lista]) =>
                  lista.map((d) => (
                    <li key={d.id} className="card flex flex-col gap-1 px-4 py-2.5 text-sm">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="line-clamp-2 break-words">
                            {porId.get(d.helper_id)?.name ?? "Ajudante"}
                            {d.description ? ` · ${d.description}` : ""}
                          </p>
                          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-[var(--color-text-faint)]">
                            <span>{curta(data)}</span>
                            <Tag>{TIPO[d.kind]}</Tag>
                            {d.payment_id && <span>pago</span>}
                          </p>
                        </div>
                        <span className="money shrink-0 font-semibold">{money(d.amount)}</span>
                      </div>
                      {!d.payment_id && (
                        <span className="-mb-1 flex items-center justify-end gap-1">
                          <Button variant="quiet" className="px-2 py-0.5 text-xs" onClick={() => editarDia(d)}>
                            Editar
                          </Button>
                          <DeleteButton onConfirm={() => apagarDia(d.id)} />
                        </span>
                      )}
                    </li>
                  ))
                )}
              </ul>
            </section>
          )}

          {/* Cadastro dos ajudantes. */}
          {pronto && (
            <section className="flex flex-col gap-2">
              <div className="flex items-baseline justify-between gap-3">
                <button
                  type="button"
                  className="text-xs font-semibold uppercase tracking-wider text-[var(--color-text-faint)]"
                  onClick={() => setVerCadastro(!verCadastro)}
                >
                  Ajudantes ({ajudantes.length}) {verCadastro ? "▴" : "▾"}
                </button>
                <Button variant="ghost" className="px-3 py-1.5 text-xs" onClick={() => editarAjudante(null)}>
                  Novo ajudante
                </Button>
              </div>
              {verCadastro &&
                ajudantes.map((a) => (
                  <div
                    key={a.id}
                    className={`card flex items-center justify-between gap-3 px-4 py-2.5 text-sm ${a.active ? "" : "opacity-60"}`}
                  >
                    <span className="min-w-0">
                      <span className="block truncate">{a.name}</span>
                      <span className="text-xs text-[var(--color-text-faint)]">
                        Diária {money(diariaDe(a, diaria))}
                        {a.active ? "" : " · desativado"}
                      </span>
                    </span>
                    <Button variant="quiet" className="shrink-0 px-2 py-0.5 text-xs" onClick={() => editarAjudante(a)}>
                      Editar
                    </Button>
                  </div>
                ))}
            </section>
          )}
        </>
      )}

      {dia && (
        <Sheet title={dia.id ? "Editar dia" : "Lançar dia"} onClose={() => setDia(null)}>
          <div className="flex flex-col gap-4">
            <Field label="Ajudante">
              <select
                className={inputClass}
                value={dia.helper_id}
                onChange={(e) =>
                  e.target.value === "__novo" ? editarAjudante(null) : mudarDia({ helper_id: e.target.value })
                }
              >
                {!dia.helper_id && <option value="">Escolha o ajudante</option>}
                {ajudantes
                  .filter((a) => a.active || a.id === dia.helper_id)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                <option value="__novo">+ Novo ajudante</option>
              </select>
            </Field>
            <Field label="Dia trabalhado">
              <input
                className={inputClass}
                type="date"
                value={dia.work_date}
                onChange={(e) => setDia({ ...dia, work_date: e.target.value })}
              />
            </Field>
            <SegmentedField
              label="Tipo"
              value={dia.kind}
              onChange={(kind) => mudarDia({ kind })}
              options={[
                { value: "full", label: "Diária" },
                { value: "half", label: "Meia diária" },
              ]}
            />
            <Field
              label="Valor"
              hint={
                dia.mexido
                  ? "Valor trocado na mão."
                  : `${TIPO[dia.kind]} de ${porId.get(dia.helper_id)?.name ?? "o ajudante"}. Pode trocar se precisar.`
              }
            >
              <input
                className={`${inputClass} money`}
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                placeholder="0,00"
                value={dia.amount}
                onChange={(e) => setDia({ ...dia, amount: e.target.value, mexido: true })}
              />
            </Field>
            <Field label="Onde trabalhou" hint="Opcional. Sai no recibo.">
              <input
                className={inputClass}
                value={dia.description}
                maxLength={200}
                placeholder="Casa Belizário - Mont Blanc, nº 130"
                onChange={(e) => setDia({ ...dia, description: e.target.value })}
              />
            </Field>

            {formError && <ErrorNote>{formError}</ErrorNote>}

            <div className="mt-2 flex gap-2">
              <Button onClick={salvarDia} disabled={saving} className="flex-1">
                {saving ? "Salvando…" : "Salvar dia"}
              </Button>
              <Button variant="ghost" onClick={() => setDia(null)}>
                Cancelar
              </Button>
            </div>
          </div>
        </Sheet>
      )}

      {ajudante && (
        <Sheet title={ajudante.id ? "Editar ajudante" : "Novo ajudante"} onClose={() => setAjudante(null)}>
          <div className="flex flex-col gap-4">
            <Field label="Nome">
              <input
                className={inputClass}
                value={ajudante.name}
                autoFocus={!ajudante.id}
                onChange={(e) => setAjudante({ ...ajudante, name: e.target.value })}
              />
            </Field>
            <Field label="CPF ou RG" hint="Opcional. Sai no recibo.">
              <input
                className={inputClass}
                inputMode="numeric"
                value={ajudante.document}
                onChange={(e) => setAjudante({ ...ajudante, document: e.target.value })}
              />
            </Field>
            <Field label="Chave Pix" hint="Opcional. Pra quando for pagar.">
              <input
                className={inputClass}
                value={ajudante.pix}
                onChange={(e) => setAjudante({ ...ajudante, pix: e.target.value })}
              />
            </Field>
            <Field label="Diária própria" hint={`Opcional. Vazio = a da empresa (${money(diaria)}).`}>
              <input
                className={`${inputClass} money`}
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                placeholder={String(diaria).replace(".", ",")}
                value={ajudante.day_rate}
                onChange={(e) => setAjudante({ ...ajudante, day_rate: e.target.value })}
              />
            </Field>

            {formError && <ErrorNote>{formError}</ErrorNote>}

            <div className="mt-2 flex gap-2">
              <Button onClick={salvarAjudante} disabled={saving} className="flex-1">
                {saving ? "Salvando…" : "Salvar ajudante"}
              </Button>
              <Button variant="ghost" onClick={() => setAjudante(null)}>
                Cancelar
              </Button>
            </div>

            {ajudante.id && (
              <div className="flex items-center justify-between gap-3 border-t border-[var(--color-line)] pt-3 text-xs text-[var(--color-text-faint)]">
                {porId.get(ajudante.id)?.active ? (
                  <>
                    <span>Desativar tira da lista do &ldquo;Lançar dia&rdquo; sem apagar o histórico.</span>
                    <Button
                      variant="ghost"
                      className="shrink-0 px-3 py-1.5 text-xs"
                      onClick={() => ativar(porId.get(ajudante.id!)!, false)}
                    >
                      Desativar
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      variant="ghost"
                      className="shrink-0 px-3 py-1.5 text-xs"
                      onClick={() => ativar(porId.get(ajudante.id!)!, true)}
                    >
                      Reativar
                    </Button>
                    <DeleteButton onConfirm={() => apagarAjudante(ajudante.id!)} />
                  </>
                )}
              </div>
            )}
          </div>
        </Sheet>
      )}

      {pagamento && (
        <Sheet title={`Pagar ${pagamento.linha.ajudante.name}`} onClose={() => setPagamento(null)}>
          <div className="flex flex-col gap-4">
            <p className="rounded-lg border border-[var(--scope)]/30 bg-[var(--scope)]/10 px-3.5 py-2.5 text-sm">
              {[
                pagamento.linha.diarias ? plural(pagamento.linha.diarias, "diária", "diárias") : null,
                pagamento.linha.meias ? plural(pagamento.linha.meias, "meia diária", "meias diárias") : null,
              ]
                .filter(Boolean)
                .join(" e ")}{" "}
              de {curta(ciclo.inicio)} a {curta(ciclo.fim)}:{" "}
              <strong className="money">{money(pagamento.linha.aPagar)}</strong>
              <span className="mt-1 block text-xs text-[var(--color-text-dim)]">
                Vira um gasto em Gastos (categoria Ajudantes) e trava os dias. Imprima o recibo e colha a
                assinatura antes.
              </span>
            </p>
            <Field label="Data do pagamento">
              <input
                className={inputClass}
                type="date"
                value={pagamento.paid_on}
                onChange={(e) => setPagamento({ ...pagamento, paid_on: e.target.value })}
              />
            </Field>
            <SegmentedField
              label="Forma de pagamento"
              value={pagamento.forma}
              onChange={(forma) => setPagamento({ ...pagamento, forma })}
              options={FORMAS.map((f) => ({ value: f, label: PAYMENT_METHOD_LABEL[f] }))}
            />
            {SAI_DE_CONTA.includes(pagamento.forma) && (dados?.contas.length ?? 0) > 0 && (
              <Field label="Saiu de qual conta" hint="Opcional.">
                <select
                  className={inputClass}
                  value={pagamento.conta}
                  onChange={(e) => setPagamento({ ...pagamento, conta: e.target.value })}
                >
                  <option value="">Não informar</option>
                  {dados!.contas.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {pagamento.linha.ajudante.pix && pagamento.forma === "pix" && (
              <p className="text-xs text-[var(--color-text-faint)]">
                Pix de {pagamento.linha.ajudante.name}: <span className="select-all">{pagamento.linha.ajudante.pix}</span>
              </p>
            )}

            {formError && <ErrorNote>{formError}</ErrorNote>}

            <div className="mt-2 flex gap-2">
              <Button onClick={pagar} disabled={saving} className="flex-1">
                {saving ? "Registrando…" : "Confirmar pagamento"}
              </Button>
              <Button variant="ghost" onClick={() => setPagamento(null)}>
                Cancelar
              </Button>
            </div>
          </div>
        </Sheet>
      )}

      {config && (
        <Sheet title="Diária, pagamento e recibo" onClose={() => setConfig(null)}>
          <div className="flex flex-col gap-4">
            <Field label="Valor da diária" hint="A meia diária é a metade. Vale pros dias lançados daqui pra frente.">
              <input
                className={`${inputClass} money`}
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                value={config.diaria}
                onChange={(e) => setConfig({ ...config, diaria: e.target.value })}
              />
            </Field>
            <Field label="Dia do pagamento" hint="De 1 a 28. O ciclo vai desse dia até a véspera dele no mês seguinte.">
              <input
                className={inputClass}
                type="number"
                inputMode="numeric"
                min={1}
                max={28}
                value={config.dia}
                onChange={(e) => setConfig({ ...config, dia: e.target.value })}
              />
            </Field>
            <Field label="Nome da empresa no recibo" hint={`Vazio = ${household?.name ?? "o nome da empresa no app"}.`}>
              <input
                className={inputClass}
                maxLength={120}
                placeholder={household?.name ?? ""}
                value={config.nome}
                onChange={(e) => setConfig({ ...config, nome: e.target.value })}
              />
            </Field>
            <Field label="CNPJ no recibo" hint="Opcional.">
              <input
                className={inputClass}
                inputMode="numeric"
                maxLength={30}
                value={config.cnpj}
                onChange={(e) => setConfig({ ...config, cnpj: e.target.value })}
              />
            </Field>
            <div className="flex flex-col gap-1.5 rounded-lg border border-[var(--color-line)] px-3.5 py-3 text-xs text-[var(--color-text-dim)]">
              <span>
                No dia do pagamento, às 8h, chega um e-mail se ainda tiver ajudante a pagar. E o Início
                mostra o aviso pros dois sócios.
              </span>
              <span className="flex flex-wrap items-center gap-2">
                <Button variant="ghost" className="px-3 py-1.5 text-xs" disabled={testando} onClick={testarEmail}>
                  {testando ? "Mandando…" : "Mandar e-mail de teste"}
                </Button>
                {resultadoTeste && <span>{resultadoTeste}</span>}
              </span>
            </div>

            {formError && <ErrorNote>{formError}</ErrorNote>}

            <div className="mt-2 flex gap-2">
              <Button onClick={salvarConfig} disabled={saving} className="flex-1">
                {saving ? "Salvando…" : "Salvar"}
              </Button>
              <Button variant="ghost" onClick={() => setConfig(null)}>
                Cancelar
              </Button>
            </div>
          </div>
        </Sheet>
      )}
    </div>
  );
}
