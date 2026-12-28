/** The paragraphs that both notices share. */
const REMEDIES = [
  'La garantie légale de conformité donne au consommateur droit à la mise en conformité du contenu numérique ou du service numérique sans retard injustifié suivant sa demande, sans frais et sans inconvénient majeur pour lui.',
  'Le consommateur peut obtenir une réduction du prix en conservant le contenu numérique ou le service numérique ou il peut mettre fin au contrat en se faisant rembourser intégralement contre renoncement au contenu numérique ou au service numérique, si :',
]

const CASES = [
  'Le professionnel refuse de mettre le contenu numérique ou le service numérique en conformité ;',
  'La mise en conformité du contenu numérique ou du service numérique est retardée de manière injustifiée ;',
  'La mise en conformité du contenu numérique ou du service numérique ne peut intervenir sans frais imposés au consommateur ;',
  'La mise en conformité du contenu numérique ou du service numérique occasionne un inconvénient majeur pour le consommateur ;',
  'La non-conformité du contenu numérique ou du service numérique persiste en dépit de la tentative de mise en conformité du professionnel restée infructueuse.',
]

const LIMITS = [
  "Le consommateur a également droit à une réduction du prix ou à la résolution du contrat lorsque le défaut de conformité est si grave qu'il justifie que la réduction du prix ou la résolution du contrat soit immédiate. Le consommateur n'est alors pas tenu de demander la mise en conformité du contenu numérique ou du service numérique au préalable.",
  "Dans les cas où le défaut de conformité est mineur, le consommateur n'a droit à l'annulation du contrat que si le contrat ne prévoit pas le paiement d'un prix.",
  "Toute période d'indisponibilité du contenu numérique ou du service numérique en vue de sa remise en conformité suspend la garantie qui restait à courir jusqu'à la fourniture du contenu numérique ou du service numérique de nouveau conforme.",
]

const PENALTY =
  "Le professionnel qui fait obstacle de mauvaise foi à la mise en œuvre de la garantie légale de conformité encourt une amende civile d'un montant maximal de 300 000 euros, qui peut être porté jusqu'à 10 % du chiffre d'affaires moyen annuel (article L. 242-18-1 du code de la consommation)."

const HIDDEN_DEFECTS =
  'de la garantie légale des vices cachés en application des articles 1641 à 1649 du code civil, pendant une durée de deux ans à compter de la découverte du défaut. Cette garantie donne droit à une réduction de prix si le contenu numérique ou le service numérique est conservé ou à un remboursement intégral contre renonciation au contenu numérique ou au service numérique.'

const NOTICES = [
  {
    title: 'Pack de démarrage (starter pack)',
    before: [
      "Le consommateur dispose d'un délai de deux ans à compter de la fourniture du contenu numérique ou du service numérique pour obtenir la mise en œuvre de la garantie légale de conformité en cas d'apparition d'un défaut de conformité. Durant un délai d'un an à compter de la date de fourniture, le consommateur n'est tenu d'établir que l'existence du défaut de conformité et non la date d'apparition de celui-ci.",
      'La garantie légale de conformité emporte obligation de fournir toutes les mises à jour nécessaires au maintien de la conformité du contenu numérique ou du service numérique.',
    ],
    after: [
      "Les droits mentionnés ci-dessus résultent de l'application des articles L. 224-25-1 à L. 224-25-31 du code de la consommation.",
      PENALTY,
      `Le consommateur bénéficie, en outre, ${HIDDEN_DEFECTS}`,
    ],
  },
  {
    title: 'Abonnement VIP',
    before: [
      "Le consommateur a droit à la mise en œuvre de la garantie légale de conformité en cas d'apparition d'un défaut de conformité durant toute la durée de l'abonnement à compter de la fourniture du contenu numérique ou du service numérique. Durant ce délai, le consommateur n'est tenu d'établir que l'existence du défaut de conformité et non la date d'apparition de celui-ci.",
      "La garantie légale de conformité emporte obligation de fournir toutes les mises à jour nécessaires au maintien de la conformité du contenu numérique ou du service numérique durant toute la durée de l'abonnement.",
    ],
    after: [
      "Ces droits résultent de l'application des articles L. 224-25-1 à L. 224-25-31 du code de la consommation.",
      PENALTY,
      `Le consommateur bénéficie également ${HIDDEN_DEFECTS}`,
    ],
  },
]

/**
 * The notices that the French consumer code (annexes to articles D. 211-3 and D. 211-4) requires
 * word for word in the terms of sale: one for a single purchase, one for a subscription.
 */
export function ConformityNotice() {
  return (
    <div lang="fr" className="grid gap-4">
      {NOTICES.map(({ title, before, after }) => (
        <section
          key={title}
          className="rounded-xl border border-slate-300/25 bg-slate-900/60 px-5 py-2 text-base"
        >
          <h3>{title}</h3>
          {[...before, ...REMEDIES].map((text) => (
            <p key={text}>{text}</p>
          ))}
          <ol>
            {CASES.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ol>
          {[...LIMITS, ...after].map((text) => (
            <p key={text}>{text}</p>
          ))}
        </section>
      ))}
    </div>
  )
}
