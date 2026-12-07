"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useScope } from "./ScopeProvider";
import { inputClass } from "./ui";
import { chaveDoCliente } from "@/lib/clientes";
import { listarClientes, ultimosClientes } from "@/lib/orcamentos-app";
import type { OrcCliente } from "@/lib/types";

/**
 * Campo de cliente igual ao da agenda (C40): digita o nome e escolhe numa
 * lista que aparece embaixo, com telefone, bairro e cidade de quem está no
 * cadastro. Dá pra digitar um nome que não está na lista.
 */

export type OpcaoCliente = {
  nome: string;
  /** "35 9196-0647 · Cidade jardim · Alfenas"; nulo pra quem só tem recebimento. */
  detalhe: string | null;
};

const detalheDe = (c: OrcCliente) => [c.phone, c.district, c.city].filter(Boolean).join(" · ") || null;

/**
 * Os clientes da empresa: quem tem recebimento (de qualquer sócio) e quem
 * está no cadastro (app de orçamentos). O mesmo cliente escrito de dois
 * jeitos aparece uma vez, com o nome do recebimento — é o do relatório.
 */
export function useClientesDaEmpresa(): OpcaoCliente[] {
  const supabase = useMemo(() => createClient(), []);
  const { members, empresa, recursos } = useScope();
  const [deRecebimento, setDeRecebimento] = useState<string[]>([]);
  const [cadastrados, setCadastrados] = useState<OrcCliente[]>(() => ultimosClientes() ?? []);

  useEffect(() => {
    if (!empresa) return;
    let vivo = true;
    supabase
      .from("incomes")
      .select("client, user_id")
      .not("client", "is", null)
      .then(({ data }) => {
        if (!vivo || !data) return;
        // De todos os sócios, mesmo vendo só "eu": o cliente é da empresa.
        const ids = members.map((m) => m.id);
        setDeRecebimento(
          (data as { client: string; user_id: string }[])
            .filter((i) => ids.includes(i.user_id))
            .map((i) => i.client)
        );
      });
    if (recursos.orcamentos)
      listarClientes()
        .then((lista) => vivo && setCadastrados(lista))
        .catch(() => {});
    return () => {
      vivo = false;
    };
  }, [supabase, empresa, members, recursos.orcamentos]);

  return useMemo(() => {
    const detalhePorChave = new Map(cadastrados.map((c) => [chaveDoCliente(c.name), detalheDe(c)]));
    const porChave = new Map<string, OpcaoCliente>();
    for (const nome of [...deRecebimento, ...cadastrados.map((c) => c.name)]) {
      const limpo = nome.trim().replace(/\s+/g, " ");
      const chave = chaveDoCliente(limpo);
      if (limpo && !porChave.has(chave)) porChave.set(chave, { nome: limpo, detalhe: detalhePorChave.get(chave) ?? null });
    }
    return Array.from(porChave.values()).sort((a, b) => a.nome.localeCompare(b.nome));
  }, [deRecebimento, cadastrados]);
}

export function CampoCliente({
  value,
  onChange,
  opcoes,
  placeholder = "Buscar cliente ou digitar o nome",
}: {
  value: string;
  onChange: (nome: string) => void;
  opcoes: OpcaoCliente[];
  placeholder?: string;
}) {
  const [aberto, setAberto] = useState(false);
  const termo = chaveDoCliente(value);
  const escolhido = termo ? opcoes.find((o) => chaveDoCliente(o.nome) === termo) : undefined;

  const sugestoes = useMemo(() => {
    if (!termo || escolhido) return [];
    const digitos = termo.replace(/\D/g, "");
    return opcoes
      .filter(
        (o) =>
          chaveDoCliente(o.nome).includes(termo) ||
          (digitos.length >= 3 && (o.detalhe ?? "").replace(/\D/g, "").includes(digitos))
      )
      .slice(0, 6);
  }, [opcoes, termo, escolhido]);

  return (
    <div className="flex flex-col gap-1.5">
      <input
        className={inputClass}
        value={value}
        maxLength={80}
        placeholder={placeholder}
        aria-label="Cliente"
        autoComplete="off"
        onChange={(event) => {
          onChange(event.target.value);
          setAberto(true);
        }}
        onFocus={() => setAberto(true)}
      />
      {aberto && sugestoes.length > 0 && (
        <ul className="flex flex-col overflow-hidden rounded-lg border border-[var(--color-line)]">
          {sugestoes.map((o) => (
            <li key={o.nome}>
              <button
                type="button"
                onClick={() => {
                  onChange(o.nome);
                  setAberto(false);
                }}
                className="flex w-full flex-col px-3.5 py-2 text-left text-sm hover:bg-[var(--color-surface-2)]"
              >
                <span className="font-medium">{o.nome}</span>
                {o.detalhe && <span className="text-xs text-[var(--color-text-faint)]">{o.detalhe}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {escolhido?.detalhe && (
        <span className="text-xs text-[var(--color-text-faint)]">{escolhido.detalhe}</span>
      )}
      {termo && !escolhido && sugestoes.length === 0 && (
        <span className="text-xs text-[var(--color-text-faint)]">
          Cliente novo: ainda não tem recebimento nem está no cadastro.
        </span>
      )}
    </div>
  );
}
