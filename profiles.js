(() => {
  const SF = (globalThis.SmartFiller = globalThis.SmartFiller || {});

  SF.profileIsNumericHint = (hint) =>
    /commission|payout|credit limit|minimum commitment|\bport\b/.test(hint) ||
    /(?:reseller|downline|sub ?partner|partner).*(?:commission|percent|%)/.test(hint);

  SF.profileTextFor = (el, hint, who) => {
    if (/broker|kafka/.test(hint)) return 'localhost:9092';
    if (/\bdid\b/.test(hint)) return `01${SF.digits(7)}`;
    if (/extension|\bext\b/.test(hint)) return SF.digits(SF.rand(3, 4));
    if (/(?:reseller|downline|sub ?partner|partner).*(?:name|company)/.test(hint)) return who.company;
    return undefined;
  };

  SF.profileNumberRange = (hint) => {
    if (/(?:commission|percent|%)/.test(hint) && /reseller|sub ?partner|downline/.test(hint)) return [1, 10];
    if (/(?:commission|percent|%)/.test(hint) && /partner/.test(hint)) return [15, 30];
    if (/commission/.test(hint)) return [1, 30];
    if (/minimum commitment|commitment/.test(hint)) return [100000, 1000000];
    if (/credit limit/.test(hint)) return [10000, 100000];
    if (/payout/.test(hint)) return [1000, 10000];
    if (/\bport\b/.test(hint)) return [5060, 5080];
    return null;
  };
})();
