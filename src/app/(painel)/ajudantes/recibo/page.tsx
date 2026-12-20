"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useScope } from "@/components/ScopeProvider";
import { Button, ErrorNote, Loading } from "@/components/ui";
import { cicloDe, porExtenso, resumoDoCiclo, type ResumoDoAjudante } from "@/lib/ajudantes";
import { formatDate, money } from "@/lib/format";
import { PAYMENT_METHOD_LABEL, type Helper, type HelperDay, type HelperPayment, type PaymentMethod } from "@/lib/types";

type Dados = {
  linha: ResumoDoAjudante | null;
  ciclo: ReturnType<typeof cicloDe>;
  forma: PaymentMethod | null;
  /** O que a empresa escolheu pro recibo (tela Ajudantes › Mudar). */
  nome: string | null;
  cnpj: string | null;
};

const TIPO: Record<HelperDay["kind"], string> = { full: "Diária", half: "Meia diária" };

/**
 * Recibo de pagamento das diárias (C48): pronto pra imprimir em duas vias
 * (empresa e ajudante), com o valor por extenso e a linha pra assinatura.
 * É o comprovante de que o ajudante recebeu.
 */
export default function ReciboPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Recibo />
    </Suspense>
  );
}

function Recibo() {
  const supabase = useMemo(() => createClient(), []);
  const params = useSearchParams();
  const { household } = useScope();
  const ajudanteId = params.get("ajudante") ?? "";
  const inicio = params.get("inicio") ?? "";
  const [dados, setDados] = useState<Dados | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!ajudanteId || !/^\d{4}-\d{2}-\d{2}$/.test(inicio)) {
      setError("Recibo sem ajudante ou ciclo. Abra pelo botão Recibo na tela Ajudantes.");
      return;
    }
    (async () => {
      const casa = await supabase
        .from("households")
        .select("helper_cycle_day, helper_receipt_name, helper_receipt_doc")
        .maybeSingle();
      const ciclo = cicloDe(inicio, Number(casa.data?.helper_cycle_day ?? Number(inicio.slice(8, 10))));
      const [ajudante, dias, pagamento] = await Promise.all([
        supabase.from("helpers").select("*").eq("id", ajudanteId).maybeSingle(),
        supabase
          .from("helper_days")
          .select("*")
          .eq("helper_id", ajudanteId)
          .gte("work_date", ciclo.inicio)
          .lte("work_date", ciclo.fim),
        supabase.from("helper_payments").select("*").eq("helper_id", ajudanteId).eq("cycle_start", ciclo.inicio),
      ]);
      if (casa.error || ajudante.error || dias.error || pagamento.error || !ajudante.data) {
        setError("Não deu para montar o recibo.");
        return;
      }
      const pagamentos = (pagamento.data ?? []) as HelperPayment[];
      // A forma de pagamento está no gasto gerado.
      let forma: PaymentMethod | null = null;
      if (pagamentos[0]) {
        const gasto = await supabase.from("expenses").select("payment_method").eq("id", pagamentos[0].expense_id).maybeSingle();
        forma = (gasto.data?.payment_method as PaymentMethod | undefined) ?? null;
      }
      const resumo = resumoDoCiclo(ciclo, [ajudante.data as Helper], (dias.data ?? []) as HelperDay[], pagamentos);
      setDados({
        linha: resumo.ajudantes[0] ?? null,
        ciclo,
        forma,
        nome: (casa.data?.helper_receipt_name as string | null) ?? null,
        cnpj: (casa.data?.helper_receipt_doc as string | null) ?? null,
      });
    })();
  }, [supabase, ajudanteId, inicio]);

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!dados) return <Loading />;
  if (!dados.linha) return <ErrorNote>Esse ajudante não tem dia lançado nesse ciclo.</ErrorNote>;

  const { linha, ciclo, forma } = dados;
  const empresa = dados.nome ?? household?.name ?? "a empresa";

  return (
    <div className="flex flex-col gap-4">
      <div className="nao-imprimir flex flex-wrap items-center justify-between gap-3">
        <Link href="/ajudantes" className="text-sm text-[var(--color-text-dim)] hover:text-[var(--color-text)]">
          &lsaquo; Ajudantes
        </Link>
        <Button onClick={() => window.print()}>Imprimir</Button>
      </div>
      <p className="nao-imprimir text-xs text-[var(--color-text-faint)]">
        Sai em duas vias, uma por folha: uma fica com a empresa, outra com o ajudante. Depois de assinado,
        dá pra tirar foto e anexar no gasto do pagamento, em Gastos.
      </p>

      <div className="so-impressao flex flex-col gap-6">
        {["Via da empresa", "Via do ajudante"].map((via) => (
          <Via key={via} via={via} linha={linha} ciclo={ciclo} empresa={empresa} cnpj={dados.cnpj} forma={forma} />
        ))}
      </div>
    </div>
  );
}

function Via({
  via,
  linha,
  ciclo,
  empresa,
  cnpj,
  forma,
}: {
  via: string;
  linha: ResumoDoAjudante;
  ciclo: ReturnType<typeof cicloDe>;
  empresa: string;
  cnpj: string | null;
  forma: PaymentMethod | null;
}) {
  const { ajudante, pagamento } = linha;
  const valor = pagamento ? Number(pagamento.amount) : linha.total;
  const partes = [
    linha.diarias ? `${linha.diarias} ${linha.diarias === 1 ? "diária" : "diárias"}` : null,
    linha.meias ? `${linha.meias} ${linha.meias === 1 ? "meia diária" : "meias diárias"}` : null,
  ].filter(Boolean);

  return (
    <article className="via rounded-lg bg-white p-6 text-[13px] leading-relaxed text-black shadow-sm sm:p-8 print:rounded-none print:p-0 print:shadow-none">
      <header className="flex items-start justify-between gap-4 border-b border-black/20 pb-3">
        <div>
          <h1 className="text-base font-bold uppercase tracking-wide">Recibo de pagamento de diárias</h1>
          <p className="text-xs text-black/60">{via}</p>
        </div>
        <p className="money shrink-0 rounded border border-black/40 px-3 py-1 text-base font-bold">{money(valor)}</p>
      </header>

      <p className="mt-4">
        Eu, <strong>{ajudante.name}</strong>
        {ajudante.document ? `, documento ${ajudante.document},` : ","} recebi de <strong>{empresa}</strong>
        {cnpj ? `, CNPJ ${cnpj},` : ""} a
        importância de <strong className="money">{money(valor)}</strong> ({porExtenso(valor)}), referente a{" "}
        {partes.join(" e ")} de trabalho como freelancer nas datas e horas abaixo relacionadas, no período de{" "}
        {formatDate(ciclo.inicio)} a {formatDate(ciclo.fim)}, e dou plena quitação desse valor.
      </p>

      <table className="mt-4 w-full border-collapse text-[12px]">
        <thead>
          <tr className="border-b border-black/30 text-left">
            <th className="py-1 pr-2 font-semibold">Data</th>
            <th className="py-1 pr-2 font-semibold">Tipo</th>
            <th className="py-1 pr-2 font-semibold">Local / serviço</th>
            <th className="py-1 text-right font-semibold">Valor</th>
          </tr>
        </thead>
        <tbody>
          {linha.dias.map((d) => (
            <tr key={d.id} className="border-b border-black/10 align-top">
              <td className="py-1 pr-2 whitespace-nowrap">{formatDate(d.work_date)}</td>
              <td className="py-1 pr-2 whitespace-nowrap">{TIPO[d.kind]}</td>
              <td className="py-1 pr-2">{d.description ?? ""}</td>
              <td className="money py-1 text-right whitespace-nowrap">{money(d.amount)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          {linha.diarias > 0 && (
            <tr>
              <td colSpan={3} className="pt-2 pr-2 text-right">
                {linha.diarias} {linha.diarias === 1 ? "diária" : "diárias"}
              </td>
              <td className="money pt-2 text-right">{money(linha.subtotalDiarias)}</td>
            </tr>
          )}
          {linha.meias > 0 && (
            <tr>
              <td colSpan={3} className="pr-2 text-right">
                {linha.meias} {linha.meias === 1 ? "meia diária" : "meias diárias"}
              </td>
              <td className="money text-right">{money(linha.subtotalMeias)}</td>
            </tr>
          )}
          <tr className="font-bold">
            <td colSpan={3} className="pt-1 pr-2 text-right">
              Total
            </td>
            <td className="money pt-1 text-right">{money(valor)}</td>
          </tr>
        </tfoot>
      </table>

      <p className="mt-4">
        Forma de pagamento:{" "}
        {forma ? PAYMENT_METHOD_LABEL[forma] : "( ) Pix   ( ) Dinheiro   ( ) Outro: ____________"}
        {ajudante.pix && forma !== "cash" ? ` · Pix: ${ajudante.pix}` : ""}
      </p>
      <p className="mt-2">
        Local e data: ______________________________,{" "}
        {pagamento ? formatDate(pagamento.paid_on) : "____/____/________"}
      </p>

      <div className="mt-12 flex flex-col items-center">
        <div className="w-72 max-w-full border-t border-black" />
        <p className="mt-1 font-semibold">{ajudante.name}</p>
        <p className="text-xs text-black/60">
          {ajudante.document ? `Documento: ${ajudante.document}` : "Documento: ______________________"}
        </p>
      </div>
    </article>
  );
}
