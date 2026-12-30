'use client';

import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { InfoTip } from '@/components/ui/info-tip';
import { linkedInPeopleSearchUrl, salaryRadarHref } from '@/lib/self-mapping/links';
import { formatMoney } from '@/lib/utils/format-price';
import type { SelfMapRole } from '@/lib/self-mapping/normalize';
import type { Id } from '../../../convex/_generated/dataModel';
import { AddToTracker } from './add-to-tracker';

function formatRange(role: SelfMapRole, locale: string): string | null {
  if (!role.salary) return null;
  const { min, max, currencyCode } = role.salary;
  const format = (amount: number) =>
    formatMoney(amount, currencyCode, locale, { notation: 'compact', maxFractionDigits: 0 });
  return `${format(min)} – ${format(max)}`;
}

const SECTION_TITLE = 'mb-2 text-sm font-bold text-foreground';

/** One role's evidence: skills, ATS keywords, salary (to check in Salary Radar), companies and who to look for. */
export function RoleDetail({ role, selfMapId }: { role: SelfMapRole; selfMapId: Id<'selfMaps'> }) {
  const t = useTranslations('tools.selfMapping.role');
  const locale = useLocale();
  const range = formatRange(role, locale);
  const company = role.companies[0]?.name;
  const salaryHref = salaryRadarHref(role.title);

  return (
    <div className="space-y-5">
      <p className="text-sm">{role.why}</p>
      {role.transferableSkills.length > 0 && (
        <section>
          <h3 className={SECTION_TITLE}>{t('why')}</h3>
          <dl className="space-y-2 text-sm">
            {role.transferableSkills.map((skill) => (
              <div key={skill.market} className="lg:grid lg:grid-cols-[10rem_1fr] lg:gap-4">
                <dt>{skill.market}</dt>
                <dd className="text-muted-foreground">{skill.evidence}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {role.atsKeywords.length > 0 && (
        <section>
          <h3 className={SECTION_TITLE}>{t('keywords')}</h3>
          <p className="text-sm text-muted-foreground">{role.atsKeywords.join(', ')}</p>
        </section>
      )}
      <section>
        <h3 className={SECTION_TITLE}>{t('salaryRange')}</h3>
        <p className="text-sm text-muted-foreground">{range ? t('salaryValue', { range }) : t('salaryUnknown')}</p>
        <Link
          href={salaryHref}
          className="inline-flex min-h-11 items-center text-sm font-bold text-accent-link md:min-h-8"
        >
          {t('salaryRadar')}
        </Link>
      </section>
      <div className="grid gap-5 sm:grid-cols-2">
        {role.companies.length > 0 && (
          <section>
            <h3 className={SECTION_TITLE}>{t('companies')}</h3>
            <ul className="space-y-4 text-sm">
              {role.companies.map((c) => (
                <li key={c.name}>
                  <span className="font-bold">{c.name}</span>
                  <span className="block text-xs text-muted-foreground">{c.why}</span>
                  <a
                    href={linkedInPeopleSearchUrl(role.title, c.name)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-accent-link underline underline-offset-4"
                  >
                    {t('companyPeople')}
                  </a>
                  <div>
                    <AddToTracker
                      selfMapId={selfMapId}
                      roleTitle={role.title}
                      company={c.name}
                      contactTitle={role.title}
                    />
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
        {role.contactTitles.length > 0 && (
          <section>
            <div className="mb-2 flex items-center gap-2">
              <h3 className="text-sm font-bold text-foreground">{t('contacts')}</h3>
              <InfoTip text={t('contactsHint')} />
            </div>
            <ul className="space-y-4 text-sm">
              {role.contactTitles.map((title) => (
                <li key={title}>
                  <a
                    href={linkedInPeopleSearchUrl(title, company)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-accent-link underline underline-offset-4"
                  >
                    {company ? t('contactAt', { title, company }) : title}
                  </a>
                  {company && (
                    <div>
                      <AddToTracker
                        selfMapId={selfMapId}
                        roleTitle={role.title}
                        company={company}
                        contactTitle={title}
                      />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
