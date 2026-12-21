"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { cicloDe } from "@/lib/ajudantes";
import { formatDate, money, toISODate } from "@/lib/format";

/**
 * Aviso no Início (C49): ajudante de ciclo já fechado que ainda não foi
 * pago. Aparece pros dois sócios, no dia do pagamento e depois, até alguém
 * marcar como pago — não depende de e-mail chegar.
 *
 * Busca depois de abrir (useEffect), com o "hoje" do celular. Sem a
 * migração 027, a consulta falha e o aviso simplesmente não aparece.
 */
export function AvisoAjudantes() {
  const supabase = useMemo(() => createClient(), []);
  const [aviso, setAviso] = useState<{ total: number; pagamento: string; hoje: boolean } | null>(null);

  useEffect(() => {
    let vivo = true;
    (async () => {
      const casa = await supabase.from("households").select("helper_cycle_day").maybeSingle();
      if (casa.error) return;
      const dia = Number(casa.data?.helper_cycle_day ?? 5);
      const hoje = toISODate(new Date());
      const atual = cicloDe(hoje, dia);
      const { data, error } = await supabase
        .from("helper_days")
        .select("work_date, amount")
        .is("payment_id", null)
        .lt("work_date", atual.inicio)
        .order("work_date");
      if (error || !data?.length || !vivo) return;
      const total = Math.round(data.reduce((t, d) => t + Number(d.amount), 0) * 100) / 100;
      // O pagamento mais antigo que ficou pra trás.
      const pagamento = cicloDe(data[0].work_date as string, dia).pagamento;
      setAviso({ total, pagamento, hoje: pagamento === hoje });
    })();
    return () => {
      vivo = false;
    };
  }, [supabase]);

  if (!aviso) return null;
  return (
    <Link
      href="/ajudantes"
      className="card flex items-center justify-between gap-3 border-[var(--color-out)]/40 px-4 py-3 text-sm transition-colors hover:border-[var(--color-out)]"
    >
      <span>
        <span className="font-medium">
          {aviso.hoje ? "Hoje é dia de pagar os ajudantes" : "Pagamento dos ajudantes atrasado"}
        </span>
        <span className="block text-xs text-[var(--color-text-faint)]">
          <span className="money">{money(aviso.total)}</span> a pagar
          {aviso.hoje ? "" : ` · venceu em ${formatDate(aviso.pagamento)}`}. Imprima o recibo e marque como pago.
        </span>
      </span>
      <span aria-hidden="true" className="text-[var(--color-text-faint)]">&rsaquo;</span>
    </Link>
  );
}
