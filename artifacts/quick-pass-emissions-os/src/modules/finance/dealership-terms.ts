// Standing owner instruction applies to every dealership, including newly added partners.
// These are dealership contract terms, not the public station's $20 inspection price.
export const STANDARD_DEALERSHIP_TERMS = {
  defaultRateCents: 1500,
  termsDays: 30,
  taxBps: 0,
  termsReference:
    "Owner-authorized dealership terms: $15 per car, monthly billing, Net 30, 0% tax.",
} as const;

type TermsReader = {
  business: {
    findFirst(args: {
      select: { dealerRateCents: true; dealerTermsDays: true; dealerTaxBps: true };
    }): Promise<{
      dealerRateCents: number | null;
      dealerTermsDays: number | null;
      dealerTaxBps: number | null;
    } | null>;
  };
};

/**
 * Standard terms for a new dealership in the current business. Businesses onboarded through
 * setup use the terms their owner entered; Quick Pass keeps its owner-authorized standard.
 */
export async function businessDealershipTerms(tx: TermsReader) {
  const business = await tx.business.findFirst({
    select: { dealerRateCents: true, dealerTermsDays: true, dealerTaxBps: true },
  });
  if (business?.dealerRateCents == null || business.dealerTermsDays == null)
    return { ...STANDARD_DEALERSHIP_TERMS };
  const taxBps = business.dealerTaxBps ?? 0;
  const dollars = (business.dealerRateCents / 100).toFixed(2);
  return {
    defaultRateCents: business.dealerRateCents,
    termsDays: business.dealerTermsDays,
    taxBps,
    termsReference: `Owner-authorized dealership terms (business setup): $${dollars} per car, Net ${business.dealerTermsDays}, ${(taxBps / 100).toFixed(2).replace(/\.?0+$/, "")}% tax.`,
  };
}
