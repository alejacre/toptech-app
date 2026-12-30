import Foundation

/// Sample data for `MockBackend`, shaped like the real Convex results.
enum MockData {
    static let now = Date().convexMillis
    static let day: Double = 24 * 60 * 60 * 1000

    static let user = CurrentUser(
        _id: "mock-user", _creationTime: now - 40 * day, email: "ana@example.com", name: "Ana García",
        image: nil, phone: nil, currentSalary: nil, profileImageId: nil, isAdmin: false, isTester: false,
        testerActivatedAt: nil, skippedOnboarding: false, createdAt: now - 40 * day
    )

    static let proPlan = Entitlements(
        isAuthenticated: true, planCode: "pro_3m_150", status: "active", modelTier: "sonnet", canUsePremium: true,
        featureLimit: 24, usageWindow: "subscription", subscriptionStartAt: now - 20 * day,
        perFeatureLimits: nil, expiresAt: now + 70 * day, cancelAtPeriodEnd: false, currentPeriodEnd: nil,
        remainingByFeature: [
            "cvRoast": 7, "salary": 8, "linkedin": 8, "mockInterview": 45, "coverLetter": 8,
            "resumeBuilder": 20, "jobFit": 10, "selfMapping": 3,
        ],
        blocked: false, blockedReason: nil
    )

    /// The signed-out / new-account plan, with the real free limits.
    static let freePlan = Entitlements(
        isAuthenticated: true, planCode: "free", status: "none", modelTier: "haiku", canUsePremium: false,
        featureLimit: 1, usageWindow: "lifetime", subscriptionStartAt: nil, perFeatureLimits: nil, expiresAt: nil,
        cancelAtPeriodEnd: nil, currentPeriodEnd: nil,
        remainingByFeature: [
            "cvRoast": 1, "salary": 1, "linkedin": 0, "mockInterview": 5, "coverLetter": 0,
            "resumeBuilder": 3, "jobFit": 2, "selfMapping": 1,
        ],
        blocked: nil, blockedReason: nil
    )

    static func application(
        id: JobApplicationID, company: String, role: String, status: JobStatus, location: String? = nil, updatedAt: Double,
        url: String? = nil, salaryMin: Double? = nil, salaryMax: Double? = nil, workMode: String? = nil, notes: String? = nil,
        appliedAt: Double? = nil, interviewDates: [Double]? = nil, createdAt: Double? = nil
    ) -> JobApplication {
        let upcoming = interviewDates?.filter { $0 >= now }.min() ?? interviewDates?.max()
        return JobApplication(
            _id: id, _creationTime: createdAt ?? updatedAt, userId: user._id, company: company, role: role, jobDescription: nil, url: url,
            salaryMin: salaryMin, salaryMax: salaryMax, location: location, workMode: workMode, status: status, notes: notes, appliedAt: appliedAt,
            interviewAt: upcoming, interviewDates: interviewDates, statusHistory: nil, offerOutcome: nil, referral: nil, channel: nil,
            referredBy: nil, referredByContactId: nil, contact: nil, lastInteractionAt: nil, nextAction: nil, nextActionDueAt: nil,
            closeReason: nil, closedBy: nil, followUpRemindedAt: nil, followedUpAt: nil, interviewRemindedFor: nil,
            nextActionRemindedFor: nil, thankYouRemindedFor: nil, createdAt: createdAt ?? updatedAt, updatedAt: updatedAt
        )
    }

    static let applications: [JobApplication] = [
        application(
            id: "mock-job-cabify", company: "Cabify", role: "Senior Frontend Engineer", status: .interviewing, location: "Madrid", updatedAt: now - 2 * day,
            url: "https://cabify.com/careers", salaryMin: 55000, salaryMax: 65000, workMode: "hybrid",
            notes: "Segunda ronda con la Engineering Manager. Repasar el caso de rendimiento del checkout.",
            appliedAt: now - 12 * day, interviewDates: [now - 4 * day, now + 3 * day], createdAt: now - 15 * day
        ),
        application(
            id: "mock-job-factorial", company: "Factorial", role: "Product Engineer", status: .applied, location: "Barcelona", updatedAt: now - day,
            salaryMin: 48000, salaryMax: 56000, workMode: "onsite", appliedAt: now - day, createdAt: now - 3 * day
        ),
        application(
            id: "mock-job-glovo", company: "Glovo", role: "Staff Engineer", status: .saved, location: "Barcelona", updatedAt: now - 5 * day,
            url: "https://jobs.glovoapp.com", workMode: "remote", createdAt: now - 5 * day
        ),
        application(
            id: "mock-job-wallapop", company: "Wallapop", role: "Full Stack Developer", status: .rejected, location: "Remoto", updatedAt: now - 7 * day,
            workMode: "remote", appliedAt: now - 20 * day, createdAt: now - 25 * day
        ),
    ]

    /// Shaped like a real `cvRoasts` row (the `cv-roast-tool.ts` output: percentile and impact enums).
    static let roast = CVRoast(
        _id: "mock-roast-1", _creationTime: now - 3 * day, userId: user._id, cvFileId: nil, cvContent: "…",
        brutalityLevel: "brutal", targetRole: "Frontend Engineer", company: nil, jobDescription: nil,
        analysis: CVRoast.Analysis(
            atsScore: .init(
                score: 72,
                keywordsFound: ["React", "Next.js", "AWS", "GraphQL", "Design systems"],
                keywordsMissing: ["TypeScript", "CI/CD", "Testing", "Accesibilidad"],
                formatIssues: ["Dos columnas: algunos ATS leen el texto desordenado", "Fechas en formatos distintos"]
            ),
            overallScore: 64, percentile: "needs_improvement",
            sixSecondVerdict: "Tiene base, pero no vende: describes tareas en lugar de impacto.",
            sections: [
                .init(name: "Resumen", score: 52, current: "Desarrollador frontend con experiencia en proyectos web.", verdict: "Genérico: podría ser de cualquiera.", rewrite: "Frontend Engineer con 5 años en React y Next.js; reduje a la mitad el tiempo de carga de un e-commerce con 2 M de visitas al mes."),
                .init(name: "Experiencia", score: 58, current: "Mejoré el rendimiento de la web.", verdict: "Tareas sin cifras.", rewrite: "Reduje el LCP de 4,1 s a 1,8 s migrando a Next.js y optimizando imágenes."),
                .init(name: "Habilidades", score: 74, current: nil, verdict: "Bien agrupadas; falta TypeScript, que piden casi todas las ofertas.", rewrite: nil),
            ],
            hardTruths: [
                "Describes tareas, no impacto: nadie sabe qué cambió gracias a ti.",
                "Tu experiencia más fuerte está en la página 2.",
                "El resumen no dice qué puesto buscas.",
            ],
            quickWins: [
                .init(title: "Cuantifica tus logros", action: "Añade una cifra a cada logro de tus dos últimos puestos.", before: "Mejoré el rendimiento", after: "Reduje el LCP de 4,1 s a 1,8 s", impact: "critical"),
                .init(title: "Añade TypeScript", action: "Inclúyelo en habilidades y en el puesto donde lo usaste.", before: nil, after: "React, Next.js, TypeScript, GraphQL", impact: "high"),
                .init(title: nil, action: "Pasa el CV a una columna.", before: nil, after: "Una sola columna, secciones en orden cronológico inverso", impact: "medium"),
            ],
            recruiterPerspective: "Perfil sólido con el stack que se busca, **mal contado**. En seis segundos veo tareas, no resultados; lo pasaría a la pila de \"quizá\".",
            methodologyScores: .init(atsCompatibility: 22, firstImpression: 14, contentAchievements: 17, professionalism: 11)
        ),
        title: "CV Frontend 2026", model: nil, jobApplicationId: nil, aiJobId: nil, createdAt: now - 3 * day, email: user.email
    )

    static let activity = Activity(
        cvRoasts: [.init(id: roast._id, brutalityLevel: "brutal", verdict: roast.analysis.sixSecondVerdict, createdAt: roast.createdAt)],
        salaryAnalyses: [.init(id: "mock-salary-1", role: "Frontend Engineer", location: "Madrid", countryCode: "ES", currencyCode: "EUR", payPeriod: "year", locale: "es", baseRange: .init(low: 42000, median: 50000, high: 61000), createdAt: now - 10 * day)],
        linkedinReviews: [.init(id: "mock-linkedin-1", score: 71, verdict: "Headline genérico", createdAt: now - 8 * day)],
        mockInterviews: [], coverLetters: [], generatedResumes: [], resumeDocuments: [],
        jobApplications: [],
        selfMaps: [.init(id: "mock-selfmap-1", createdAt: now - 12 * day)]
    )

    /// One personal milestone and one a bootcamp cohort assigned, so Inicio shows the programme panel.
    static let milestones = MilestoneProgress(
        milestones: [
            .init(
                id: "personal:cv_updated", templateId: nil, instanceId: "mock-um-1", key: "cv_updated", title: nil, type: "cv",
                status: "completed", required: true, scope: "personal", organizationId: nil, organizationName: nil, cohortId: nil,
                cohortName: nil, source: "feature_use", evidenceType: nil, evidenceValue: nil, evidenceNote: nil, availableAt: nil,
                dueAt: nil, overdue: false, startedAt: nil, completedAt: now - 3 * day, waivedAt: nil, updatedAt: now - 3 * day,
                persisted: true, migratedFromLegacy: false, sortOrder: 100
            ),
            .init(
                id: "template:mock-tpl-aws", templateId: "mock-tpl-aws", instanceId: nil, key: nil, title: "Certificación AWS Cloud Practitioner",
                type: "certification", status: "available", required: false, scope: "cohort", organizationId: "mock-org-1",
                organizationName: "Bootcamp Ejemplo", cohortId: "mock-cohort-1", cohortName: "Otoño 2026", source: nil, evidenceType: nil,
                evidenceValue: nil, evidenceNote: nil, availableAt: nil, dueAt: now + 30 * day, overdue: false, startedAt: nil,
                completedAt: nil, waivedAt: nil, updatedAt: nil, persisted: false, migratedFromLegacy: false, sortOrder: 300
            ),
        ],
        completedCount: 1, waivedCount: 0, resolvedCount: 1, totalCount: 2,
        requiredCount: 1, requiredResolvedCount: 1, overdueCount: 0, progressPercent: 50
    )

    static let completedJob = AIJobStatus(
        status: .completed, result: nil, modelUsed: "mock", error: nil, type: "cvRoast", salaryContext: nil,
        resultId: roast._id.rawValue, createdAt: now - 3 * day, completedAt: now - 3 * day
    )

    static let runningJob = AIJobStatus(
        status: .processing, result: nil, modelUsed: nil, error: nil, type: "cvRoast", salaryContext: nil,
        resultId: nil, createdAt: now, completedAt: nil
    )

    static let voiceQuota = VoiceQuota(unlimited: false, limitSeconds: 3600, usedSeconds: 900, remainingSeconds: 2700, window: "subscription")
}
