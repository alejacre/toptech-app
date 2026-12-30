import Foundation

/// Mock Interview sample data: a finished voice interview with its report.
extension MockData {
    static let voiceInterviewId: MockInterviewID = "mock-voice-interview"

    static let voiceInterview = MockInterviewRecord(
        _id: voiceInterviewId, userId: user._id, format: "voice", company: "general", companyName: "Cabify",
        role: "Senior Frontend Engineer", question: "Senior Frontend Engineer", interviewType: "mixed", language: "es",
        durationSeconds: 842, transcript: [
            TranscriptTurn(speaker: .interviewer, text: "Hola, soy Marina. Cuéntame quién eres y qué te trae a este puesto.", typed: nil),
            TranscriptTurn(speaker: .candidate, text: "Soy ingeniera frontend con seis años de experiencia, los tres últimos liderando el checkout de una app de movilidad.", typed: nil),
            TranscriptTurn(speaker: .interviewer, text: "Háblame de un proyecto del que estés orgullosa. ¿Qué parte fue tuya?", typed: nil),
            TranscriptTurn(speaker: .candidate, text: "Rehicimos el pago en un trimestre. Yo diseñé la arquitectura y coordiné a cuatro personas.", typed: true),
        ],
        coachTips: [VoiceCoachTip(turnIndex: 3, question: "Háblame de un proyecto del que estés orgullosa.", text: "Cierra con el impacto: di cuánto subió la conversión.")],
        analysis: .object([
            "overallScore": .number(74),
            "verdict": .string("Respondes con estructura y criterio técnico. Te falta cerrar cada historia con el impacto medido."),
            "questions": .array([
                .object([
                    "question": .string("Cuéntame quién eres y qué te trae a este puesto."),
                    "score": .number(78),
                    "summary": .string("Clara y breve, con un hilo que lleva al puesto."),
                    "missing": .array([.string("Por qué esta empresa y no otra.")]),
                ]),
                .object([
                    "question": .string("Háblame de un proyecto del que estés orgullosa."),
                    "score": .number(66),
                    "summary": .string("Buen contexto y tu papel queda claro."),
                    "missing": .array([.string("El resultado con cifras."), .string("Qué aprendiste.")]),
                ]),
            ]),
            "strengths": .array([.string("Estructura cada respuesta en contexto, acción y resultado."), .string("Hablas de decisiones técnicas con seguridad.")]),
            "gaps": .array([.object(["point": .string("No mides el impacto."), "quote": .string("Rehicimos el pago en un trimestre.")])]),
            "weakestAnswer": .object([
                "question": .string("Háblame de un proyecto del que estés orgullosa."),
                "original": .string("Rehicimos el pago en un trimestre. Yo diseñé la arquitectura y coordiné a cuatro personas."),
                "improved": .string("Rehicimos el pago en un trimestre: diseñé la arquitectura, coordiné a cuatro personas y la conversión subió un 12 %."),
                "why": .string("Termina en el resultado, que es lo que el entrevistador recuerda."),
            ]),
            "deliveryNotes": .string("Ritmo tranquilo y pocas muletillas."),
            "nextSteps": .array([
                .object(["action": .string("Añade una cifra de impacto a cada experiencia del CV."), "tool": .string("resume")]),
                .object(["action": .string("Vuelve a practicar la pregunta del proyecto."), "tool": .string("practice")]),
            ]),
        ]),
        jobApplicationId: "mock-job-cabify", createdAt: now - 2 * day
    )

    static let recentMockInterviews = [
        MockInterviewSummary(
            id: voiceInterviewId, company: "Cabify", question: "Senior Frontend Engineer", format: "voice",
            durationSeconds: 842, score: 74, title: nil, seniorityLevel: nil, createdAt: now - 2 * day
        ),
    ]

    static func interviewContext(_ applications: [JobApplication]) -> InterviewContext {
        let open = applications.filter { $0.status != .rejected }
        return InterviewContext(
            applications: open.map {
                InterviewContext.Application(id: $0._id, company: $0.company, role: $0.role, status: $0.status.rawValue, updatedAt: $0.updatedAt, hasDescription: true)
            },
            defaultApplicationId: open.first?._id,
            cvOptions: [InterviewContext.CVOption(kind: "resume", id: "mock-resume", title: "CV Ana García", updatedAt: now - 3 * day, tailoredFor: nil)],
            defaultCv: InterviewContext.CVReference(kind: "resume", id: "mock-resume")
        )
    }
}
