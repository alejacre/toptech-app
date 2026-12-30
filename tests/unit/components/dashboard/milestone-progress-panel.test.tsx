import React from 'react';
import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Id } from '../../../../convex/_generated/dataModel';
import { render } from '../../../utils/render';
import { getMilestoneActionHref, MilestoneProgressView } from '@/components/dashboard/milestone-progress-panel';
import type { MilestoneProgress } from '@/lib/tool-catalogue';

vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

type Milestone = MilestoneProgress['milestones'][number];

function personalMilestone(overrides: Partial<Milestone> = {}): Milestone {
  return {
    id: 'personal:cv_updated',
    templateId: undefined,
    instanceId: undefined,
    key: 'cv_updated',
    title: undefined,
    type: 'cv',
    status: 'available',
    required: true,
    scope: 'personal',
    organizationId: undefined,
    organizationName: undefined,
    cohortId: undefined,
    cohortName: undefined,
    source: null,
    evidenceType: undefined,
    evidenceValue: undefined,
    evidenceNote: undefined,
    availableAt: undefined,
    dueAt: undefined,
    overdue: false,
    startedAt: undefined,
    completedAt: undefined,
    waivedAt: undefined,
    updatedAt: undefined,
    persisted: false,
    migratedFromLegacy: false,
    sortOrder: 100,
    ...overrides,
  } as Milestone;
}

function progress(milestones: Milestone[]): MilestoneProgress {
  const completedCount = milestones.filter((item) => item.status === 'completed').length;
  const waivedCount = milestones.filter((item) => item.status === 'waived').length;
  const resolvedCount = completedCount + waivedCount;
  const required = milestones.filter((item) => item.required);
  return {
    milestones,
    completedCount,
    waivedCount,
    resolvedCount,
    totalCount: milestones.length,
    requiredCount: required.length,
    requiredResolvedCount: required.filter((item) => ['completed', 'waived'].includes(item.status)).length,
    overdueCount: milestones.filter((item) => item.overdue).length,
    progressPercent: milestones.length > 0 ? Math.round((resolvedCount / milestones.length) * 100) : 0,
  };
}

describe('MilestoneProgressView', () => {
  it('maps actionable milestones to their product tools', () => {
    expect(getMilestoneActionHref('cv')).toBe('/cv-roast');
    expect(getMilestoneActionHref('linkedin')).toBe('/brand-boost');
    expect(getMilestoneActionHref('certification')).toBeUndefined();
  });

  it('renders start, continue, and explicit certification actions', () => {
    const onUpdate = vi.fn();
    const available = personalMilestone({ dueAt: Date.now() - 1, overdue: true });
    const linkedin = personalMilestone({
      id: 'personal:linkedin_updated',
      key: 'linkedin_updated',
      type: 'linkedin',
      status: 'in_progress',
      source: 'manual',
      startedAt: 1,
      updatedAt: 1,
      persisted: true,
      sortOrder: 200,
    });
    const certification = personalMilestone({
      id: 'template:certification',
      templateId: 'template-certification' as Id<'milestoneTemplates'>,
      key: undefined,
      title: 'AWS certification',
      type: 'certification',
      status: 'in_progress',
      required: false,
      scope: 'cohort',
      organizationId: 'organization-1' as Id<'organizations'>,
      organizationName: 'Career Program',
      cohortId: 'cohort-1' as Id<'cohorts'>,
      cohortName: 'Autumn 2026',
      source: 'student',
      dueAt: Date.now() + 1_000,
      startedAt: 1,
      updatedAt: 1,
      persisted: true,
      sortOrder: 20,
    });

    render(<MilestoneProgressView progress={progress([available, linkedin, certification])} onUpdate={onUpdate} />);

    expect(screen.getByRole('progressbar', { name: 'progressLabel' })).toHaveAttribute('aria-valuenow', '0');
    expect(screen.getByText('overdue')).toBeInTheDocument();
    expect(screen.getByText('AWS certification')).toBeInTheDocument();
    expect(screen.getByText('optional')).toBeInTheDocument();
    expect(screen.getByText('cohortScope')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'startAction' }));
    fireEvent.click(screen.getByRole('button', { name: 'continueAction' }));
    fireEvent.click(screen.getByRole('button', { name: 'completeAction' }));
    expect(onUpdate).toHaveBeenNthCalledWith(1, expect.objectContaining({ id: available.id }), 'in_progress');
    expect(onUpdate).toHaveBeenNthCalledWith(2, expect.objectContaining({ id: linkedin.id }), 'in_progress');
    expect(onUpdate).toHaveBeenNthCalledWith(3, expect.objectContaining({ id: certification.id }), 'completed');
  });

  it('does not render student actions for locked, completed, or waived milestones', () => {
    const locked = personalMilestone({
      id: 'template:locked',
      templateId: 'template-locked' as Id<'milestoneTemplates'>,
      status: 'locked',
      availableAt: Date.now() + 1_000,
    });
    const completed = personalMilestone({
      id: 'personal:linkedin_updated',
      key: 'linkedin_updated',
      type: 'linkedin',
      status: 'completed',
      source: 'manual',
      completedAt: 2,
      updatedAt: 2,
      persisted: true,
      sortOrder: 200,
    });
    const waived = personalMilestone({
      id: 'template:waived',
      templateId: 'template-waived' as Id<'milestoneTemplates'>,
      key: undefined,
      type: 'certification',
      status: 'waived',
      source: 'org_admin',
      waivedAt: 3,
      updatedAt: 3,
      persisted: true,
    });

    render(<MilestoneProgressView progress={progress([locked, completed, waived])} onUpdate={vi.fn()} />);

    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '67');
    expect(screen.getByText('availableOn')).toBeInTheDocument();
    expect(screen.getByText('waived')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
