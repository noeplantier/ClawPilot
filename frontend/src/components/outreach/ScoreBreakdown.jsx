import StateChip from "@/components/outreach/StateChip";
import { coverageLabel, explainTotal, formatDateTime } from "@/lib/outreachFormat";
import { evidenceText } from "@/lib/evidenceText";

// "Why this score": one row per signal with its weight, the points it earned and the evidence behind it.
export default function ScoreBreakdown({ detail }) {
  if (!detail) {
    return (
      <p className="text-sm text-soft" data-testid="score-empty">
        Ce prospect n&apos;a pas encore été noté. Lancez une recherche ou recalculez le score.
      </p>
    );
  }
  const total = explainTotal(detail.breakdown);
  return (
    <div className="space-y-3" data-testid="score-breakdown">
      <p className="text-sm text-soft">
        Le score est la somme des points des signaux <strong>détectés</strong>, borné entre 0 et 100. Les signaux
        <em> non détectés</em> ou <em>inconnus</em> n&apos;ajoutent rien et ne retirent jamais rien : une observation manquante n&apos;est pas un défaut.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-white/[0.04] border-b border-border">
            <tr className="text-left mono-accent">
              <th className="p-2">signal</th>
              <th className="p-2">état</th>
              <th className="p-2 text-right">poids</th>
              <th className="p-2 text-right">points</th>
              <th className="p-2">preuve</th>
            </tr>
          </thead>
          <tbody>
            {detail.breakdown.map((line) => (
              <tr key={line.signal} className="border-b border-border align-top" data-testid={`breakdown-${line.signal}`}>
                <td className="p-2 font-medium">{line.label}</td>
                <td className="p-2 whitespace-nowrap">
                  <StateChip state={line.state} />
                </td>
                <td className="p-2 text-right font-mono text-soft">{line.weight}</td>
                <td className="p-2 text-right font-mono font-bold">{line.points}</td>
                <td className="p-2 text-soft">{evidenceText(line.explanation)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="bg-white/[0.04]">
              <td className="p-2 font-bold" colSpan={3}>
                Total
              </td>
              <td className="p-2 text-right font-mono font-bold" data-testid="score-total">
                {detail.score}
              </td>
              <td className="p-2 text-soft">
                {total.clamped ? `${total.raw} points bruts, plafonnés à ${total.capped}. ` : ""}
                {total.observed} signaux pondérés observables sur {total.weighted} (couverture {coverageLabel(detail.coverage)}).
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="mono-accent text-faint">
        configuration v{detail.version} « {detail.config_label} » · empreinte {detail.config_hash} · calculé le {formatDateTime(detail.computed_at)}
      </p>
    </div>
  );
}
