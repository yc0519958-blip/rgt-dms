const amazonMarkets = [
  { site: 'US', domain: 'amazon.com', currency: 'USD' },
  { site: 'DE', domain: 'amazon.de', currency: 'EUR' },
  { site: 'UK', domain: 'amazon.co.uk', currency: 'GBP' },
  { site: 'CA', domain: 'amazon.ca', currency: 'CAD' },
  { site: 'FR', domain: 'amazon.fr', currency: 'EUR' },
  { site: 'IT', domain: 'amazon.it', currency: 'EUR' },
  { site: 'ES', domain: 'amazon.es', currency: 'EUR' },
  { site: 'JP', domain: 'amazon.co.jp', currency: 'JPY' },
  { site: 'AU', domain: 'amazon.com.au', currency: 'AUD' },
  { site: 'NL', domain: 'amazon.nl', currency: 'EUR' },
  { site: 'SE', domain: 'amazon.se', currency: 'SEK' },
  { site: 'PL', domain: 'amazon.pl', currency: 'PLN' },
  { site: 'BE', domain: 'amazon.com.be', currency: 'EUR' },
  { site: 'MX', domain: 'amazon.com.mx', currency: 'MXN' },
  { site: 'IN', domain: 'amazon.in', currency: 'INR' },
  { site: 'AE', domain: 'amazon.ae', currency: 'AED' },
  { site: 'SA', domain: 'amazon.sa', currency: 'SAR' },
  { site: 'SG', domain: 'amazon.sg', currency: 'SGD' },
  { site: 'BR', domain: 'amazon.com.br', currency: 'BRL' },
]

function amazonMarketForHost(host) {
  const name = host.toLowerCase()
  const market = amazonMarkets.find(({ domain }) => name === domain || name.endsWith('.' + domain))
  if (!market) throw new Error('无法识别 Amazon 站点：' + host)
  return market
}

function amazonPriceRange(rules, currency) {
  if (rules.priceRanges && Object.hasOwn(rules.priceRanges, currency)) return rules.priceRanges[currency]
  if (['USD', 'CAD', 'GBP', 'EUR'].includes(currency)) {
    return { min: rules.minPrice ?? 8, max: rules.maxPrice ?? 45 }
  }
  return null
}
