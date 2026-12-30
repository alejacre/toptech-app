# Job sources research: "5 offers a day + validated apply via MCP"

> Referenced by `termsReviewReference` in `convex/lib/dailyOffers/sources.ts`.
> The one rule: never automate LinkedIn or Easy Apply, and never submit an application server-side.

Research date: 2026-10-21. Primary sources only. Inline cites like [1] point to the numbered **Sources** list. When a primary page couldn't be fetched, the text says so. Not legal advice.

## Bottom line

- **Use public ATS job-board feeds first: Greenhouse, Lever, Ashby, Recruitee, Personio XML, Teamtailor RSS.** All are free and need no key to read [3][4][6][9][10][11]. Several Spain/EU tech employers were verified live, e.g. Cabify (66 jobs on Greenhouse), Docplanner (41 on Ashby), Idealista (43 on Teamtailor). These are the employers' own published ads, and Lever says outright that "These jobs may be scraped by third parties" [4].
- **No ATS lets a third party submit an application through its API.** Greenhouse, Lever, Ashby, Workable and Recruitee (from 10 Feb 2027) all need the employer's own key [3][4][7][8][11]. The final "send" therefore has to be the user submitting the employer's hosted form or emailing, with TOPTECH preparing the materials. It can't be a server-side POST from TOPTECH.
- **Second-tier aggregators with clean terms: Himalayas** (free, commercial use allowed, 10k requests/day, must use its `applicationLink`) [21], **Remotive / RemoteOK** (attribution and link-back required, Remotive delays jobs 24 h) [19][20], and **Adzuna** (free key, but a licence is needed "for any use in a product or service that generates revenue or leads", which TOPTECH is) [15].
- **InfoJobs is the only Spain-specific official API.** It has a public offer-search endpoint, but its terms-of-use page returns 404 and its cost and limits are unpublished [13]. Ask InfoJobs before shipping.
- **Avoid scraping LinkedIn, Indeed, Welcome to the Jungle, Tecnoempleo and Jooble.** Their terms explicitly ban scrapers and bots [25][26][28][29][17]. Tecnoempleo's robots.txt blocks ClaudeBot and GPTBot [30].
- **LinkedIn Easy Apply: never automate it, not even through Claude in Chrome on the user's own account.** §8.2 bans "browser plugins and add-ons" and "bots or other unauthorized automated methods" [25]. Anthropic makes users responsible for "third-party website terms of service, including any restrictions on automated access" [33]. The safe pattern is that TOPTECH opens the LinkedIn job URL and the user clicks Easy Apply and pastes the materials.
- **Crawling career pages directly is low-risk only when narrow:** per employer, ads only, respect robots.txt, strip recruiter personal data, always link back. CV-Online v Melons (C-762/19) makes systematic copying and re-indexing of a job-ad database actionable when it threatens the site's investment [36].
- **Cap sends at 5 a day, matching the product promise; hard cap 10 a day per user, with approval offer by offer.** No platform publishes a numeric daily cap. The only published number is Lever's 2 application POSTs per second [4].

## Sources table

| Source                      | Access                                                                                                                                   | Terms (allowed use)                                                                                                                                                                                                                           | Apply via API?                                                                                               | Cost                                | Spain/EU tech coverage                                                                                                                       | Risk                                     | Source link |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ----------- |
| Greenhouse Job Board API    | `GET boards-api.greenhouse.io/v1/boards/{token}/jobs`, no auth                                                                           | "Job Board data is publicly available, so authentication is not required for any GET endpoints" [3]. No aggregation or caching terms found.                                                                                                   | No. POST needs the company API key, "MUST BE PROXIED ON YOUR SERVERS" [3]                                    | Free                                | ES: cabify 66, typeform 11, wallapop 5, feverup 573, ebury 143. EU: n26 34, doctolib 153, getyourguide 74, celonis 215, adyen 248, sumup 337 | Low                                      | [3]         |
| Lever Postings API          | `GET api.lever.co/v0/postings/{site}?mode=json`, no auth                                                                                 | "published ... are publicly viewable. These jobs may be scraped by third parties." [4]                                                                                                                                                        | No. Needs a key generated by the employer's Super Admin. 429 above 2 POST/s [4]                              | Free                                | ES: jobandtalent 30, lodgify 10. EU: qonto 45, contentsquare 18, spotify 80                                                                  | Low                                      | [4]         |
| Ashby public posting API    | `GET api.ashbyhq.com/posting-api/job-board/{name}`, no auth                                                                              | Only: "If you host your own careers page, you can use this data to populate it." [6] No third-party terms.                                                                                                                                    | No. `applicationForm.submit` "Requires the `candidatesWrite` permission" [7]                                 | Free                                | ES: docplanner 41, kiwi 6, amenitiz 23, sesame 25, abacum 17. EU: preply 124, alan 129, mollie 46                                            | Low                                      | [6][7]      |
| Workable                    | `GET www.workable.com/api/accounts/{sub}?details=true`, no auth [8]                                                                      | No explicit terms                                                                                                                                                                                                                             | No. Needs the employer's Bearer token with `w_candidates` scope [8]                                          | Free                                | Glovo and Typeform accounts exist but returned `"jobs":[]`                                                                                   | Low (little data)                        | [8]         |
| SmartRecruiters Posting API | `GET api.smartrecruiters.com/v1/companies/{id}/postings`. Docs say "supports both API Key and OAuth 2.0", but it works without a key [9] | No explicit terms                                                                                                                                                                                                                             | Application API is "for our customers and partners" [9]                                                      | Free to read                        | No Spanish company found. Unknown slugs also return 200 with 0 results                                                                       | Low - med                                | [9]         |
| Personio XML                | `GET {company}.jobs.personio.de/xml`, no auth [10]                                                                                       | No explicit terms (support article returned 403)                                                                                                                                                                                              | No. Needs company credentials (reference page 404)                                                           | Free                                | kiwi 3                                                                                                                                       | Low                                      | [10]        |
| Teamtailor                  | `{x}.teamtailor.com/jobs.rss` (public). REST API needs a company key                                                                     | Not verified (docs render only with JS)                                                                                                                                                                                                       | Only with a company key (not verified)                                                                       | Free (RSS)                          | idealista 43, seedtag 18                                                                                                                     | Low                                      | -           |
| Recruitee Careers API       | `GET {x}.recruitee.com/api/offers`. No auth today. A company token is required "Deadline ... **10 February 2027**" [11]                  | No explicit terms. XML feed and widget "are not covered by the Careers API token" [11]                                                                                                                                                        | `POST /offers/:slug/candidates` acts "like a candidate applying", but needs the company token after Feb 2027 | Free                                | holded 10                                                                                                                                    | Low (switch to the XML feed by Feb 2027) | [11]        |
| InfoJobs API                | `GET api.infojobs.net/api/9/offer`, Basic auth with your app's client ID and secret [12][13]                                             | Terms link points to "#" and /terms-of-use returns 404. Not verified                                                                                                                                                                          | Has candidate scopes ("job application"); OAuth pages returned 404                                           | Not published                       | Best for Spain (all sectors, incl. IT)                                                                                                       | Med (terms unknown)                      | [12][13]    |
| EURES / Europass            | No public jobs API found                                                                                                                 | Legal notice is a JS app; not verified                                                                                                                                                                                                        | No                                                                                                           | -                                   | EU-wide, weak for tech                                                                                                                       | -                                        | [14]        |
| SEPE / Empléate             | No API. datos.gob.es has statistics only                                                                                                 | -                                                                                                                                                                                                                                             | No                                                                                                           | -                                   | Aggregator of other portals                                                                                                                  | -                                        | [31][32]    |
| Adzuna API                  | `api.adzuna.com/v1/api/jobs/{country}/search/{page}` with app_id/app_key                                                                 | Attribution: label "Adzuna" at least 116×23 px, linked. A licence is required "for any use in a product or service that generates revenue or leads" [15]                                                                                      | No                                                                                                           | Free key, commercial licence needed | `es` very likely (adzuna.es exists); not verified on the API page                                                                            | Med (licence)                            | [15][16]    |
| Jooble API                  | Key by request form                                                                                                                      | No API terms. Site terms ban "web spiders, bots ... crawlers, harvesters" [17]                                                                                                                                                                | No                                                                                                           | Not stated                          | Not verified                                                                                                                                 | Med                                      | [17]        |
| Careerjet API               | Publisher API key, Basic auth (from search snippets)                                                                                     | Pages failed to load (certificate error); not verified                                                                                                                                                                                        | No                                                                                                           | Not verified                        | Spanish site exists                                                                                                                          | Med                                      | -           |
| Indeed                      | No public search API. Partner docs cover only Job Sync/XML/Disposition (docs.indeed.com returned 403)                                    | ES terms §3.5: "Se prohíbe el uso de cualquier tipo de automatización, script o bot para automatizar el proceso de Solicitud vía Indeed" [26]                                                                                                 | No                                                                                                           | -                                   | High (but unusable)                                                                                                                          | **High**                                 | [26]        |
| Glassdoor                   | No official API page found                                                                                                               | Not verified                                                                                                                                                                                                                                  | No                                                                                                           | -                                   | -                                                                                                                                            | High                                     | -           |
| Remotive                    | `GET remotive.com/api/remote-jobs`                                                                                                       | "link back to the URL found on Remotive AND mention Remotive as a source". Max 4 calls a day advised; "delayed by 24 hours"; "do not submit Remotive jobs to third Party websites"; using jobs to collect signups "constitutes a breach" [19] | No                                                                                                           | Free                                | Remote only                                                                                                                                  | Low - med (no lead capture)              | [19]        |
| RemoteOK                    | `GET remoteok.com/api`                                                                                                                   | "link back (with follow, and without nofollow!) ... and mention Remote OK as a source", or "we'll have to suspend API access" [20]                                                                                                            | No                                                                                                           | Free                                | Remote only                                                                                                                                  | Low                                      | [20]        |
| We Work Remotely            | Category RSS feeds                                                                                                                       | Terms page returned 403; not verified                                                                                                                                                                                                         | No                                                                                                           | Free                                | Remote only                                                                                                                                  | Med                                      | -           |
| Arbeitnow                   | `arbeitnow.com/api/job-board-api`, no key                                                                                                | "providing a link back to Arbeitnow.com"; "may revoke the permission ... at any time" [22]                                                                                                                                                    | No                                                                                                           | Free                                | Mostly Germany                                                                                                                               | Low                                      | [22]        |
| Himalayas                   | `GET himalayas.app/jobs/api[/search]`, free key                                                                                          | "personal and commercial integrations" allowed; "Clearly identify Himalayas as the source"; every Apply "must use the applicationLink"; no passing jobs to other boards; remove expired jobs. 60/min, 10k/day [21]                            | No (its link only)                                                                                           | Free                                | Remote; ISO `country=ES` filter (untested)                                                                                                   | Low                                      | [21]        |
| Tecnoempleo                 | No API                                                                                                                                   | Legal pages 404. robots.txt has `Disallow: /` for ClaudeBot, anthropic-ai, GPTBot [30]                                                                                                                                                        | No                                                                                                           | -                                   | High for ES tech, but off-limits                                                                                                             | **High**                                 | [30]        |
| Manfred (getmanfred)        | No jobs API. GitHub has the `mac` CV format (CC-BY-SA-4.0) and a public-salary list (Apache-2.0)                                         | -                                                                                                                                                                                                                                             | No                                                                                                           | -                                   | ES tech (talent agency)                                                                                                                      | - (partnership only)                     | [23]        |
| Welcome to the Jungle       | No API                                                                                                                                   | §10 bans any "software, device, script, robot… to web 'scrape'" [29]                                                                                                                                                                          | No                                                                                                           | -                                   | ES/FR tech                                                                                                                                   | **High**                                 | [29]        |
| LinkedIn                    | Job Posting API is partner-only: "We are currently not accepting new partnerships" [27]. No job-search API                               | §8.2 bans scraping and automation [25]                                                                                                                                                                                                        | Only "Apply Connect" for ATS partners [27]                                                                   | -                                   | Highest                                                                                                                                      | **High**                                 | [25][27]    |

Coverage gaps: Glovo, TravelPerk, Factorial, Revolut and Wallbox weren't found on Greenhouse, Lever or Ashby under those slugs. They likely use other ATSs or custom pages; not verified. Doctolib and Qonto publish on two ATSs at once, so de-duplicate by company and title.

## LinkedIn and Easy Apply

- **User Agreement §8.2 (effective 3 Nov 2025)** [25]. You agree not to:
  - "Develop, support or use software, devices, scripts, robots or any other means or processes (such as crawlers, browser plugins and add-ons or any other technology) to scrape or copy the Services"
  - "Use bots or other unauthorized automated methods to access the Services, add or download contacts, send or redirect messages ... or otherwise drive inauthentic engagement".
- **Enforcement:** §3.4: "LinkedIn reserves the right to restrict, suspend, or terminate your account if you breach this Contract". §9 adds "account restrictions for significant violations" [25].
- **Extensions:** "we don't permit the use of any third party software, including 'crawlers', bots, browser plug-ins, or browser extensions" [24].
- **APIs:**
  - Job Posting API: "We are currently not accepting new partnerships", "restricted to those developers approved by LinkedIn" [27].
  - Apply Connect is for ATS partners posting jobs, not for candidate-side tools.
  - There is no public job-search API.
- **hiQ v. LinkedIn:**
  - The Ninth Circuit (18 Apr 2022, No. 17-16783) held again that scraping public pages is likely not access "without authorization" under the US CFAA (Computer Fraud and Abuse Act) [34].
  - On remand, the district court reportedly ruled in late 2022 that hiQ breached the User Agreement. The case reportedly ended in a stipulated consent judgment with a permanent injunction and USD 500,000.
  - **Not verified from primary:** the N.D. Cal. docket (3:17-cv-03301) on CourtListener and Justia returned 403, and the PDF opinion couldn't be text-extracted here.
  - Practical meaning: the CFAA question doesn't protect a breach of LinkedIn's contract, and US law doesn't apply in the EU anyway.
- **Conclusion for Easy Apply:**
  - Neither TOPTECH nor an AI agent (Claude in Chrome included) should click or submit Easy Apply, fill its forms, or scrape LinkedIn job pages. This applies even on the user's own logged-in account, which is the account LinkedIn would restrict.
  - Safe pattern:
    1. TOPTECH gets the offer from a non-LinkedIn source, or the user pastes the LinkedIn URL themselves.
    2. TOPTECH prepares the CV and cover letter.
    3. TOPTECH opens the link.
    4. The user clicks Easy Apply, uploads the file and submits.
    5. TOPTECH logs the application in the tracker when the user confirms.

## Career-page scraping in the EU (case law)

- **Database Directive 96/9/EC, Art. 7(1):**
  - A maker with a "substantial investment in either the obtaining, verification or presentation of the contents" may prevent extraction or re-utilization of "the whole or of a substantial part".
  - Art. 7(5) also catches "repeated and systematic extraction ... of insubstantial parts".
  - Art. 8(1) lets a lawful user take insubstantial parts "for any purposes whatsoever".
  - Art. 15 voids contract terms that override Art. 8 [35].
  - Spain transposes this in LPI art. 133 - 135 [39].
- **Ryanair v PR Aviation (C-30/14):** if a database isn't protected by copyright or the sui generis right, the Directive "do[es] not preclude the author ... from laying down contractual limitations on its use by third parties" [37]. In practice, a site's terms of use can bind scrapers either way.
- **CV-Online Latvia v Melons (C-762/19, 3 Jun 2021).** This is the job-ad metasearch case (kurdarbs.lv indexed cv.lv).
  - Operative part: a specialised engine that "copies and indexes the whole or a substantial part of a database freely accessible on the Internet and then allows its users to search that database ... is 'extracting' and 're-utilising'".
  - That copying "may be prohibited ... where those acts ... constitute a risk to the possibility of redeeming that investment" [36].
  - Para 44: the "main criterion" is "the risk that that investment may not be redeemed".
- **Applied to TOPTECH:**
  - A single employer's careers page is a weak sui generis claim: the investment is in hiring, not in building a database.
  - An ATS that invites reuse (Lever [4]) is low risk.
  - Job boards (InfoJobs, Tecnoempleo, WTTJ) are exactly the CV-Online case. Avoid systematic copying from them.
- **robots.txt and TDM (text-and-data-mining) opt-out:**
  - RFC 9309 rules are ones crawlers "are requested to honor" and "are not a form of access authorization" [40].
  - The DSM Directive Art. 4(3) TDM exception doesn't apply where rights are reserved "by machine-readable means". Recital 18 counts "metadata and terms and conditions" [38].
  - Re-publishing ads to users is re-utilisation, which goes beyond TDM. Treat robots.txt `Disallow` and terms of use as binding.
- **GDPR:**
  - Recruiter names and emails in ads are personal data. Processing them needs an Art. 6(1)(f) legitimate-interest balancing.
  - Art. 14 requires notice to the people concerned "at the latest within one month" unless notice involves "disproportionate effort" [41].
  - Simplest route: don't store recruiter personal data. Keep only the job and the apply URL.
- **Low-risk recipe:**
  - Use official ATS feeds or the employer's own page.
  - Fetch only for the user's target companies, at most daily.
  - Honour robots.txt and terms of use.
  - Store minimal fields plus the source URL, always link back, and drop expired ads.
  - Don't re-publish ads publicly. Keep them per user.

## Claude in Chrome for auto-apply

- **Capabilities:** the extension lets Claude "read, click, and navigate websites". It is available on paid plans and can be launched from the side panel, Cowork or Claude Code [42].
- **Permission modes:**
  - Default is "Automatically approve": Claude screens its own actions and pauses when approval is needed.
  - The alternative, "Manually approve", lets the user review each action before it runs [33].
  - Confirmation is always required for "certain high-risk actions such as downloading a file or entering sensitive information", and Claude asks "before accessing financial sites" [33].
- **Blocked categories:** "Adult content websites" and "Known pirated content sites". Team and Enterprise admins can set allowlists and blocklists [33][42].
- **Responsibility:** users must respect "third-party website terms of service, including any restrictions on automated access" [33].
- **Anthropic Usage Policy (effective 12 Nov 2026)** [43]:
  - It bans actions that "circumvent the guardrails or terms of other platforms or services".
  - It bans "Utilize automation ... to engage in spammy behavior".
  - "Agentic use cases must comply with the Usage Policy."
- **Answer:** using Claude in Chrome to submit LinkedIn Easy Apply (or Indeed Apply) still breaches LinkedIn §8.2 and Indeed §3.5. The user's account is the one acting through automation, and the Anthropic AUP adds a second violation. Manual-approve mode doesn't change that: the extension is still the automation.
- **Acceptable use** (assumption, check per site): filling a plain employer form, e.g. Greenhouse- or Lever-hosted, in Manually approve mode, with the user pressing Submit. Those vendors don't ban browser automation in what we read, but they do run spam protection [3][4].

## AI Act and GDPR

- **Annex III point 4(a)** lists as high-risk "AI systems intended to be used for the recruitment or selection of natural persons, in particular to place targeted job advertisements, to analyse and filter job applications, and to evaluate candidates" [44].
- **Who it targets:** the wording points at the employer or recruiter side (systems that filter or evaluate candidates). A candidate-side tool that ranks offers for the user (Job Fit) and drafts the user's own CV doesn't evaluate or select natural persons.
- The Art. 50 transparency duties for AI-generated text and normal GDPR still apply.
- **Timing:** the EU AI Act Service Desk timeline, which reflects the Digital Omnibus on AI, shows high-risk Annex III obligations applying from **2 Dec 2027** [45]. The final Omnibus text was not verified.
- **GDPR, user side:**
  - Job Fit and the generated CVs process the user's own data under contract (Art. 6(1)(b)).
  - Art. 22 (solely automated decisions) is not triggered, because the user decides each send.
  - Keep a log of each approval for accountability.

## Daily send limits

- **No numeric daily cap is published:**
  - LinkedIn: no official Help article; the "50/day" figures are forum folklore.
  - Indeed: §3.5 bans automation; "puede imponer límites" without numbers [26].
  - InfoJobs: terms not reachable (HTTP 405). Its robots.txt disallows `/inscripcion_oferta.cfm` and `/ver-oferta.xhtml`.
  - Greenhouse: the hosted form has "built-in spam protection measures" [3].
  - Ashby: returns a `"blocked"` flag on submit with no stated trigger [7].
- **Only published numbers:**
  - Lever: 429 above 2 application POSTs per second [4].
  - Himalayas: 60 requests per minute, 10k per day (reads) [21].
  - Remotive: about 4 reads per day [19].
- **Recommendation: default 5 approved applications a day per user, hard cap 10, and at most 1 application per company per 30 days.** Space sends at least a few minutes apart and never batch-submit.
- **Rationale:**
  - It matches the "5 a day" promise.
  - It stays far below any anti-spam heuristics.
  - Recruiters see repeated applications to one company as spam.
  - Approval offer by offer naturally rate-limits sends.

## Open questions / not verified

- InfoJobs API terms of use, cost, rate limits and the OAuth "apply on behalf" scope (pages return 404 or 405). Ask InfoJobs developer support directly.
- Adzuna: confirm `es` country support and the price of a commercial licence.
- Teamtailor and Personio: official reuse terms (JS-rendered or 403 pages).
- hiQ v. LinkedIn: 2022 district-court summary judgment and consent judgment terms (docket 403).
- Careerjet, We Work Remotely, Glassdoor and EURES: terms or API pages not fetchable.
- Which ATSs Glovo, TravelPerk, Factorial and Revolut use (not found on Greenhouse, Lever or Ashby).
- Final adopted text of the AI Act Digital Omnibus.
- Spain's transposition of the DSM Art. 4 TDM exception (not found in the consolidated LPI text).

## Sources

1. (reserved)
2. (reserved)
3. Greenhouse Job Board API - https://docs.greenhouse.io/job-board.html
4. Lever Postings API README - https://github.com/lever/postings-api/blob/master/README.md
5. Greenhouse Harvest API (rate limits; v1/v2 removed 31 Aug 2026) - https://docs.greenhouse.io/harvest.html
6. Ashby public job posting API - https://developers.ashbyhq.com/docs/public-job-posting-api
7. Ashby applicationForm.submit - https://developers.ashbyhq.com/reference/applicationformsubmit
8. Workable help, jobs API - https://help.workable.com/hc/en-us/articles/115012771647
9. SmartRecruiters Posting API - https://developers.smartrecruiters.com/docs/posting-api ; Application API - https://developers.smartrecruiters.com/docs/application-api-1
10. Personio, retrieving open positions - https://developer.personio.de/docs/retrieving-open-job-positions
11. Recruitee Careers API authentication - https://docs.recruitee.com/reference/authentication-1.md
12. InfoJobs developer portal - https://developer.infojobs.net/
13. InfoJobs app auth - https://developer.infojobs.net/documentation/app-auth/index.xhtml
14. EURES job search - https://europa.eu/eures/portal/jv-se/
15. Adzuna API terms - https://developer.adzuna.com/docs/terms_of_service
16. Adzuna API overview - https://developer.adzuna.com/overview
17. Jooble API - https://jooble.org/api/about ; terms - https://jooble.org/info/terms
18. (reserved)
19. Remotive API - https://github.com/remotive-com/remote-jobs-api
20. RemoteOK API (legal notice in JSON) - https://remoteok.com/api
21. Himalayas API - https://himalayas.app/api ; terms - https://himalayas.app/terms#api
22. Arbeitnow API - https://www.arbeitnow.com/api/job-board-api ; terms §11 - https://www.arbeitnow.com/terms
23. Manfred GitHub - https://github.com/getmanfred
24. LinkedIn Help, prohibited software and extensions - https://www.linkedin.com/help/linkedin/answer/a1341387
25. LinkedIn User Agreement (eff. 3 Nov 2025) - https://www.linkedin.com/legal/user-agreement
26. Indeed España, Condiciones del servicio (1 Apr 2026) §3.5 - https://es.indeed.com/legal
27. LinkedIn Job Posting API overview - https://learn.microsoft.com/en-us/linkedin/talent/job-postings/api/overview
28. (reserved)
29. Welcome to the Jungle terms - https://www.welcometothejungle.com/en/pages/terms
30. Tecnoempleo robots.txt - https://www.tecnoempleo.com/robots.txt
31. Empléate - https://www.empleate.gob.es/empleo/
32. datos.gob.es public-job-portal statistics - https://datos.gob.es/en/catalogo/l01360577-estadisticas-sobre-el-portal-web-de-ofertas-de-empleo-publico1
33. Using Claude in Chrome safely - https://support.claude.com/en/articles/12902428-using-claude-in-chrome-safely
34. hiQ Labs v. LinkedIn, 9th Cir. No. 17-16783 (18 Apr 2022) - https://cdn.ca9.uscourts.gov/datastore/opinions/2022/04/18/17-16783.pdf
35. Directive 96/9/EC - https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:31996L0009
36. CV-Online Latvia v Melons, C-762/19 - https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:62019CJ0762
37. Ryanair v PR Aviation, C-30/14 - https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:62014CJ0030
38. Directive (EU) 2019/790 (DSM), Art. 4 and recital 18 - https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32019L0790
39. Ley de Propiedad Intelectual (RDL 1/1996), arts. 133 - 135 - https://www.boe.es/buscar/act.php?id=BOE-A-1996-8930
40. RFC 9309 Robots Exclusion Protocol - https://www.rfc-editor.org/rfc/rfc9309
41. GDPR (Regulation 2016/679) - https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32016R0679
42. Getting started with Claude in Chrome - https://support.claude.com/en/articles/12012173-getting-started-with-claude-in-chrome
43. Anthropic Usage Policy - https://www.anthropic.com/legal/aup
44. AI Act Annex III (AI Act Service Desk) - https://ai-act-service-desk.ec.europa.eu/en/ai-act/annex-3
45. AI Act implementation timeline - https://ai-act-service-desk.ec.europa.eu/en/ai-act/timeline/timeline-implementation-eu-ai-act

Note: EUR-Lex returned a bot challenge, so EU texts [35][36][37][38][41] were read from the same official CELEX documents via publications.europa.eu. Company job counts were checked live on 2026-10-21 against the endpoints in the table.
