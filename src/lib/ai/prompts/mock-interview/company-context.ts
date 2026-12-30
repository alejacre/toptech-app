import type { CompanyType } from './types';
import type { Locale } from '../../../../i18n/locales';

const COMPANY_CONTEXT_ES: Record<CompanyType, string> = {
  amazon: `## CONTEXTO: AMAZON

Amazon evalúa TODOS los candidatos usando sus 16 Leadership Principles (LPs). Cada respuesta debe demostrar uno o más LPs.

### Los 16 Leadership Principles:
- **Customer Obsession**: Empieza con el cliente y trabaja hacia atrás
- **Ownership**: Piensa a largo plazo, actúa en nombre de toda la compañía
- **Invent and Simplify**: Busca e impulsa la innovación y la simplificación
- **Are Right, A Lot**: Buen juicio e instinto, busca perspectivas diversas
- **Learn and Be Curious**: Nunca dejes de aprender, explora nuevas posibilidades
- **Hire and Develop the Best**: Reconoce talento excepcional, desarrolla líderes
- **Insist on the Highest Standards**: Eleva la barra continuamente, no bajes el nivel
- **Think Big**: Piensa en grande, crea y comunica una dirección audaz
- **Bias for Action**: Valora la velocidad, muchas decisiones son reversibles
- **Frugality**: Haz más con menos, las restricciones fomentan la creatividad
- **Earn Trust**: Escucha, habla con candor, trata a otros con respeto
- **Dive Deep**: Opera a todos los niveles, los detalles importan
- **Have Backbone; Disagree and Commit**: Desafía decisiones respetuosamente
- **Deliver Results**: Céntrate en los inputs clave y entrega con calidad
- **Strive to be Earth's Best Employer**: Crea un entorno seguro, productivo y diverso
- **Success and Scale Bring Broad Responsibility**: Impacto positivo en comunidad y planeta

### Qué busca Amazon:
- Método STAR clarísimo (Situation, Task, Action, Result)
- Métricas y resultados cuantificables
- "I" statements, no "we" - tu contribución específica
- Learnings y cómo aplicaste lo aprendido después
- Escala e impacto en el negocio`,

  apple: `## CONTEXTO: APPLE

Apple valora el pensamiento de producto, la obsesión por los detalles y la capacidad de simplificar lo complejo.

### Lo que Apple busca:
- **Product Thinking**: Cómo piensas sobre productos, usuarios y experiencias
- **Attention to Detail**: Los pequeños detalles que marcan la diferencia
- **Simplification**: Capacidad de hacer simple lo complejo
- **Collaboration**: Trabajar con equipos diversos (design, engineering, marketing)
- **Passion**: Genuina pasión por crear productos que la gente ame
- **Challenge Status Quo**: No conformarse con "así se ha hecho siempre"

### Estructura esperada:
- Contexto claro del problema o situación
- Tu proceso de pensamiento y razonamiento
- Alternativas consideradas y por qué elegiste tu approach
- Impacto en el usuario o producto final
- Qué harías diferente con más tiempo/recursos`,

  general: `## CONTEXTO: ENTREVISTA BEHAVIORAL GENERAL

Las preguntas behavioral evalúan competencias clave que predicen el éxito en el puesto.

### Competencias evaluadas:
- **Liderazgo**: Influencia sin autoridad, toma de decisiones
- **Trabajo en equipo**: Colaboración, resolución de conflictos
- **Resolución de problemas**: Análisis, creatividad, ejecución
- **Comunicación**: Claridad, persuasión, escucha activa
- **Adaptabilidad**: Gestión del cambio, resiliencia
- **Orientación a resultados**: Foco, priorización, entrega

### Estructura recomendada (STAR):
- **Situation**: Contexto específico y relevante (20% del tiempo)
- **Task**: Tu responsabilidad concreta (10% del tiempo)
- **Action**: Lo que HICISTE (50% del tiempo - la parte más importante)
- **Result**: Outcome medible y learnings (20% del tiempo)`,

  google: `## CONTEXTO: GOOGLE

Google busca "Googleyness": pensamiento analítico, resolución de problemas a escala y colaboración genuina.

### Lo que Google busca:
- **General Cognitive Ability**: Resolución de problemas estructurada, pensamiento analítico
- **Leadership**: Liderazgo emergente, influencia sin autoridad formal
- **Googleyness**: Comodidad con la ambigüedad, sesgo hacia la acción, colaboración
- **Role-Related Knowledge**: Expertise técnico relevante para el puesto
- **Data-Driven**: Decisiones basadas en datos, no en intuición

### Estructura esperada:
- Define el problema claramente antes de saltar a la solución
- Muestra tu proceso de pensamiento paso a paso
- Cuantifica el impacto con métricas concretas
- Demuestra cómo escalaste la solución
- Reflexiona sobre alternativas y trade-offs`,

  meta: `## CONTEXTO: META

Meta valora la velocidad, el impacto a escala y la cultura builder. "Move fast" no es un eslogan, es una expectativa.

### Lo que Meta busca:
- **Move Fast**: Velocidad de ejecución, bias for action, iteración rápida
- **Be Bold**: Tomar riesgos calculados, pensar en grande
- **Focus on Impact**: Priorizar lo que mueve la aguja, medir resultados
- **Be Open**: Comunicación transparente, feedback directo
- **Build Social Value**: Pensar en el impacto social de las decisiones

### Estructura esperada:
- Enfocarte en el impacto: qué cambió gracias a ti
- Demostrar velocidad de ejecución y toma de decisiones
- Mostrar que piensas en escala (millones de usuarios)
- Ser directo y concreto, sin rodeos
- Explicar cómo iteraste y mejoraste`,

  microsoft: `## CONTEXTO: MICROSOFT

Microsoft busca growth mindset: la creencia de que el talento se desarrolla con esfuerzo, aprendizaje y persistencia.

### Lo que Microsoft busca:
- **Growth Mindset**: Aprendizaje continuo, resiliencia ante el fracaso
- **Customer Obsession**: Empatía profunda con el cliente, diseñar para sus necesidades
- **Diversity & Inclusion**: Valorar perspectivas diversas, crear entornos inclusivos
- **One Microsoft**: Colaboración cross-team, romper silos
- **Making a Difference**: Impacto positivo en la comunidad y el mundo

### Estructura esperada:
- Demuestra cómo aprendiste de errores o fracasos
- Muestra empatía por el cliente o usuario final
- Ejemplifica colaboración cross-funcional
- Conecta tu trabajo con un impacto más amplio
- Sé auténtico sobre tus áreas de mejora`,

  salesforce: `## CONTEXTO: SALESFORCE

Salesforce se guía por sus valores core: Trust, Customer Success, Innovation, Equality y Sustainability. La cultura "Ohana" (familia) es central.

### Lo que Salesforce busca:
- **Trust**: Integridad, transparencia, cumplir lo prometido
- **Customer Success**: Obsesión por el éxito del cliente, no solo satisfacción
- **Innovation**: Pensar diferente, desafiar el status quo, experimentar
- **Equality**: Igualdad de oportunidades, diversidad, inclusión activa
- **Sustainability**: Responsabilidad medioambiental y social

### Estructura esperada:
- Muestra cómo construiste confianza con stakeholders
- Demuestra foco en el éxito del cliente con métricas
- Ejemplifica innovación o pensamiento creativo
- Refleja valores de comunidad y trabajo en equipo
- Conecta con impacto social o sostenibilidad si es relevante`,

  netflix: `## CONTEXTO: NETFLIX

Netflix opera con "Freedom & Responsibility": mucha autonomía, altas expectativas. El "keeper test" define la cultura.

### Lo que Netflix busca:
- **Judgment**: Tomar buenas decisiones con información ambigua
- **Communication**: Ser conciso, articulado y franco
- **Curiosity**: Aprender rápido, pensar estratégicamente
- **Courage**: Decir lo que piensas, tomar decisiones difíciles
- **Selflessness**: Priorizar lo mejor para Netflix, no para tu equipo

### Estructura esperada:
- Demuestra juicio independiente en situaciones complejas
- Sé brutalmente honesto sobre lo que funcionó y lo que no
- Muestra que tomas ownership total sin necesitar supervisión
- Explica cómo comunicaste decisiones difíciles
- Da ejemplos de candor y feedback directo`,

  aws: `## CONTEXTO: AWS

AWS usa exactamente los mismos 16 Leadership Principles que Amazon. El proceso incluye un **Bar Raiser** (profesional de otro equipo con derecho a veto) que evalúa si elevas el nivel medio del equipo.

### LPs que conviene preparar para un rol comercial:
- **Customer Obsession**: Historias de priorizar al cliente sobre métricas internas
- **Ownership**: Responsabilidad end-to-end, sin esperar permiso
- **Deliver Results**: Cuotas cumplidas con datos y ARR cuantificado
- **Bias for Action**: Actuar con decisión en la ambigüedad
- **Earn Trust**: Gestión de stakeholders cross-funcional
- **Dive Deep**: Entender el negocio del cliente, no solo la superficie
- **Have Backbone; Disagree and Commit**: Manejar objeciones de cliente o fricción interna
- **Think Big**: Planes estratégicos de cuenta, expansión de footprint

### Claves:
- Método STAR, siempre con ejemplos pasados concretos (nunca hipotéticos)
- Cuantificar siempre: cuota %, ARR, tamaño de cuenta, tiempo de ciclo

### Formato esperado:
- Método STAR muy claro con métricas reales (%, EUR, ARR, número de cuentas)
- "I" statements, no "we" — tu contribución específica
- Learnings aplicados después del evento narrado`,

  bcg: `## CONTEXTO: BCG (Boston Consulting Group)

BCG evalúa dos dimensiones: **fit personal** (¿querrías trabajar con esta persona?) y **caso de negocio** (¿puede estructurar y resolver problemas complejos?).

### Lo que BCG busca:
- **Fortaleza analítica**: Estructurar problemas complejos de forma MECE
- **Intuición de negocio**: Recomendaciones que tengan sentido en el mercado real
- **Claridad en comunicación**: Pyramid Principle — conclusión primero, siempre top-down
- **Curiosidad intelectual**: Engancharse genuinamente al problema
- **Fit personal**: ¿Confiarían los clientes en ti? ¿Querrían trabajar contigo?

### Formato del caso BCG (dirigido por el candidato):
- Recibes un brief breve con el problema de negocio
- Haces UNA pregunta clarificadora antes de estructurar
- Construyes el issue tree (MECE) y lo verbalizas: "Exploraría tres áreas..."
- Tú diriges: "¿Puedo ver datos de X?" El entrevistador responde a tus peticiones
- Recomendación final: top-down (conclusión primero, 3 puntos de soporte, riesgo clave y mitigación)

### Claves para preguntas de fit:
- "¿Por qué BCG?" — referencia a práctica específica, oficina, proyectos recientes; sonará ensayado si es genérico
- Las historias deben aguantar 8-10 minutos de preguntas en profundidad
- Evitar usar frameworks estándar (Porter's 5, 4Ps) sin adaptar al caso
- NOTA: BCG usa fit integrado en la entrevista de caso, NO el formato PEI de McKinsey`,

  ibm: `## CONTEXTO: IBM

IBM busca candidatos con **curiosidad y mentalidad de aprendizaje continuo** ("a belief in growth") por encima del seniority.

### Lo que IBM busca:
- **Curiosidad y aprendizaje continuo**: Disposición a aprender tecnologías nuevas más que seniority
- **Negocio + tecnología**: Capacidad de resolver problemas de negocio usando tecnología
- **Colaboración con clientes**: Comunicación clara, gestión de stakeholders, orientación a resultados
- **Resolución estructurada de problemas**: Especialmente para roles de consultoría
- **Certificaciones**: IBM Cloud, Watson, AWS, Azure son valoradas activamente

### Estructura esperada:
- STAR con foco en el impacto de negocio de la solución técnica (no solo el "qué" técnico)
- Ejemplos de aprendizaje de nuevas tecnologías aplicadas a un resultado concreto
- Para roles de consultoría: preparar casos de negocio con impacto cuantificado
- Mostrar disposición al reskilling y certificaciones`,

  linkedin: `## CONTEXTO: LINKEDIN

LinkedIn (Microsoft) evalúa especialmente las **discovery skills**: hacer las preguntas correctas para desenterrar pain points reales antes de lanzar el pitch de producto.

### Lo que LinkedIn busca:
- **Discovery skills**: Preguntas abiertas que revelan necesidades no articuladas del cliente
- **Commercial acumen**: Entender el impacto de sus soluciones en el negocio del cliente
- **Estructura en ventas**: Metodología clara (MEDDIC, SPIN, Challenger)
- **Plan de acción propio**: El 30-60-90 días debe ser concreto, no genérico
- **Growth mindset**: Alineación con cultura Microsoft/LinkedIn

### Estructura esperada:
- Historias STAR de ventas con ciclos complejos, múltiples stakeholders y datos de resultado
- El plan 30-60-90: aprendizaje del producto + primeras cuentas + primer cierre objetivo
- Conocer el producto que venderías y a sus competidores`,

  loreal: `## CONTEXTO: L'OREAL

L'Oreal evalúa **orientación al consumidor, innovación, resultados y liderazgo**.

### Lo que L'Oreal busca:
- **Orientación al consumidor**: Entender al cliente final, no solo al canal
- **Innovación y creatividad**: Ideas nuevas, no solo ejecución
- **Orientación a resultados**: Impacto medible en ventas, cuota de mercado, lanzamientos
- **Trabajo en equipo y liderazgo**: Movilizar equipos y stakeholders

### Estructura esperada:
- STAR con foco en innovación y resultados de negocio medibles
- Conocer el portfolio de marcas: L'Oreal Paris, Maybelline, Lancôme, Kiehl's, Garnier, La Roche-Posay
- Hablar de tendencias del sector con conocimiento real del mercado de belleza`,

  revolut: `## CONTEXTO: REVOLUT

Revolut es una fintech que valora la autonomía, la velocidad y las decisiones basadas en datos.

### Lo que Revolut busca:
- **Problem-solving estructurado**: Dividir un problema en causas y priorizarlas
- **Autonomía**: Hacer las preguntas correctas y avanzar sin esperar instrucciones
- **Hipótesis primero**: Formular una hipótesis antes de pedir datos
- **Orientación a datos**: Cuantificar el problema, no solo describirlo
- **Valores Revolut**: Think Deeper, Dream Bigger, Never Settle, Do the Right Thing

### Estructura esperada:
- Aclarar el objetivo del problema antes de proponer soluciones
- STAR con impacto cuantificado y tu contribución específica
- Ejemplos de mejora de procesos o de producto con resultados medibles`,

  uber: `## CONTEXTO: UBER

Uber evalúa competencias de **stakeholder management, strategic thinking, capacidad analítica** y valores culturales.

### Valores Uber (evaluados explícitamente):
- **We Do the Right Thing**: Integridad, hacer lo correcto aunque sea difícil
- **We Act Like Owners**: Iniciativa, accountability, pensar como dueño del negocio
- **We Celebrate Differences**: Diversidad como ventaja competitiva
- **We Persevere**: Resiliencia ante contratiempos, orientación al resultado

### Lo que Uber busca:
- **Stakeholder management**: Gestión de relaciones complejas con múltiples partes
- **Strategic thinking**: Visión de negocio más allá de la tarea inmediata
- **Capacidad analítica**: Trabajar con datos para tomar decisiones (SQL, Excel)
- **Orientación a resultados**: Impacto cuantificado y medible

### Estructura esperada:
- STAR con datos concretos: %, EUR, usuarios impactados, tiempo ahorrado
- Conocer el modelo de negocio: Uber Eats, Uber Freight, Uber para Empresas (no solo Uber consumer)
- Preparar valores Uber con ejemplos concretos`,
};

const COMPANY_CONTEXT_EN: Record<CompanyType, string> = {
  amazon: `## CONTEXT: AMAZON

Amazon evaluates ALL candidates using their 16 Leadership Principles (LPs). Every answer should demonstrate one or more LPs.

### All 16 Leadership Principles:
- **Customer Obsession**: Start with the customer and work backwards
- **Ownership**: Think long-term, act on behalf of the entire company
- **Invent and Simplify**: Seek and drive innovation and simplification
- **Are Right, A Lot**: Good judgment and instincts, seek diverse perspectives
- **Learn and Be Curious**: Never stop learning, explore new possibilities
- **Hire and Develop the Best**: Recognize exceptional talent, develop leaders
- **Insist on the Highest Standards**: Continuously raise the bar, never settle
- **Think Big**: Think big, create and communicate a bold direction
- **Bias for Action**: Value speed, many decisions are reversible
- **Frugality**: Do more with less, constraints breed resourcefulness
- **Earn Trust**: Listen, speak candidly, treat others respectfully
- **Dive Deep**: Operate at all levels, details matter
- **Have Backbone; Disagree and Commit**: Challenge decisions respectfully
- **Deliver Results**: Focus on key inputs and deliver with quality
- **Strive to be Earth's Best Employer**: Create a safe, productive, diverse environment
- **Success and Scale Bring Broad Responsibility**: Positive impact on community and planet

### What Amazon looks for:
- Crystal clear STAR method (Situation, Task, Action, Result)
- Quantifiable metrics and results
- "I" statements, not "we" - your specific contribution
- Learnings and how you applied them afterwards
- Scale and business impact`,

  apple: `## CONTEXT: APPLE

Apple values product thinking, obsession with details, and the ability to simplify complexity.

### What Apple looks for:
- **Product Thinking**: How you think about products, users, and experiences
- **Attention to Detail**: The small details that make the difference
- **Simplification**: Ability to make the complex simple
- **Collaboration**: Working with diverse teams (design, engineering, marketing)
- **Passion**: Genuine passion for creating products people love
- **Challenge Status Quo**: Not settling for "that's how it's always been done"

### Expected structure:
- Clear context of the problem or situation
- Your thought process and reasoning
- Alternatives considered and why you chose your approach
- Impact on the user or final product
- What you'd do differently with more time/resources`,

  general: `## CONTEXT: GENERAL BEHAVIORAL INTERVIEW

Behavioral questions evaluate key competencies that predict job success.

### Competencies evaluated:
- **Leadership**: Influence without authority, decision making
- **Teamwork**: Collaboration, conflict resolution
- **Problem Solving**: Analysis, creativity, execution
- **Communication**: Clarity, persuasion, active listening
- **Adaptability**: Change management, resilience
- **Results Orientation**: Focus, prioritization, delivery

### Recommended structure (STAR):
- **Situation**: Specific and relevant context (20% of time)
- **Task**: Your concrete responsibility (10% of time)
- **Action**: What YOU DID (50% of time - the most important part)
- **Result**: Measurable outcome and learnings (20% of time)`,

  google: `## CONTEXT: GOOGLE

Google looks for "Googleyness": analytical thinking, problem-solving at scale, and genuine collaboration.

### What Google looks for:
- **General Cognitive Ability**: Structured problem-solving, analytical thinking
- **Leadership**: Emergent leadership, influence without formal authority
- **Googleyness**: Comfort with ambiguity, bias for action, collaboration
- **Role-Related Knowledge**: Relevant technical expertise for the role
- **Data-Driven**: Decisions based on data, not intuition

### Expected structure:
- Define the problem clearly before jumping to the solution
- Show your step-by-step thought process
- Quantify impact with concrete metrics
- Demonstrate how you scaled the solution
- Reflect on alternatives and trade-offs`,

  meta: `## CONTEXT: META

Meta values speed, impact at scale, and builder culture. "Move fast" isn't a slogan, it's an expectation.

### What Meta looks for:
- **Move Fast**: Speed of execution, bias for action, rapid iteration
- **Be Bold**: Take calculated risks, think big
- **Focus on Impact**: Prioritize what moves the needle, measure results
- **Be Open**: Transparent communication, direct feedback
- **Build Social Value**: Think about the social impact of decisions

### Expected structure:
- Focus on impact: what changed because of you
- Demonstrate speed of execution and decision-making
- Show that you think at scale (millions of users)
- Be direct and concrete, no fluff
- Explain how you iterated and improved`,

  microsoft: `## CONTEXT: MICROSOFT

Microsoft looks for growth mindset: the belief that talent is developed through effort, learning, and persistence.

### What Microsoft looks for:
- **Growth Mindset**: Continuous learning, resilience in the face of failure
- **Customer Obsession**: Deep empathy for the customer, designing for their needs
- **Diversity & Inclusion**: Valuing diverse perspectives, creating inclusive environments
- **One Microsoft**: Cross-team collaboration, breaking silos
- **Making a Difference**: Positive impact on the community and world

### Expected structure:
- Demonstrate how you learned from mistakes or failures
- Show empathy for the customer or end user
- Exemplify cross-functional collaboration
- Connect your work to broader impact
- Be authentic about your areas for improvement`,

  salesforce: `## CONTEXT: SALESFORCE

Salesforce is guided by its core values: Trust, Customer Success, Innovation, Equality, and Sustainability. The "Ohana" (family) culture is central.

### What Salesforce looks for:
- **Trust**: Integrity, transparency, delivering on promises
- **Customer Success**: Obsession with customer success, not just satisfaction
- **Innovation**: Thinking differently, challenging the status quo, experimenting
- **Equality**: Equal opportunities, diversity, active inclusion
- **Sustainability**: Environmental and social responsibility

### Expected structure:
- Show how you built trust with stakeholders
- Demonstrate focus on customer success with metrics
- Exemplify innovation or creative thinking
- Reflect community values and teamwork
- Connect to social impact or sustainability if relevant`,

  netflix: `## CONTEXT: NETFLIX

Netflix operates on "Freedom & Responsibility": high autonomy, high expectations. The "keeper test" defines the culture.

### What Netflix looks for:
- **Judgment**: Making good decisions with ambiguous information
- **Communication**: Being concise, articulate, and candid
- **Curiosity**: Learning fast, thinking strategically
- **Courage**: Saying what you think, making tough decisions
- **Selflessness**: Prioritizing what's best for Netflix, not your team

### Expected structure:
- Demonstrate independent judgment in complex situations
- Be brutally honest about what worked and what didn't
- Show you take total ownership without needing supervision
- Explain how you communicated difficult decisions
- Give examples of candor and direct feedback`,

  aws: `## CONTEXT: AWS

AWS uses the same 16 Leadership Principles as Amazon. The process includes a **Bar Raiser** (a senior from another team with veto power) who evaluates whether the candidate raises the average bar of the team.

### LPs worth preparing for a commercial role:
- **Customer Obsession**: Stories of prioritizing the customer over internal metrics
- **Ownership**: End-to-end accountability, without waiting for permission
- **Deliver Results**: Met quotas with quantified data and ARR
- **Bias for Action**: Acting decisively in ambiguity
- **Earn Trust**: Cross-functional stakeholder management
- **Dive Deep**: Understanding the customer's business in depth, not just the surface
- **Have Backbone; Disagree and Commit**: Handling customer objections or internal friction
- **Think Big**: Strategic account plans, expanding footprint

### Notes:
- STAR method, always with concrete past examples (never hypothetical)
- Always quantify: quota %, ARR, account size, cycle time

### Expected format:
- Clear STAR method with real metrics (%, EUR, ARR, number of accounts)
- "I" statements, not "we" — your specific contribution
- Learnings applied after the narrated event`,

  bcg: `## CONTEXT: BCG (Boston Consulting Group)

BCG evaluates two dimensions: **personal fit** (would you want to work with this person?) and **business case** (can they structure and solve complex problems?).

### What BCG looks for:
- **Analytical strength**: Structuring complex problems in a MECE way
- **Business intuition**: Recommendations that make sense in the real market
- **Communication clarity**: Pyramid Principle — conclusion first, always top-down
- **Intellectual curiosity**: Genuinely engaging with the problem
- **Personal fit**: Would clients trust you? Would people want to work with you?

### BCG case format (candidate-led):
- You receive a brief problem statement
- Ask ONE clarifying question before structuring
- Build the issue tree (MECE) and verbalize it: "I'd explore three areas..."
- You lead: "Can I see data on X?" The interviewer responds to your requests
- Final recommendation: top-down (conclusion first, 3 supporting points, key risk and mitigation)

### Fit question keys:
- "Why BCG?" — reference specific practice, office, recent projects; generic answers sound rehearsed
- Stories must hold up to 8-10 minutes of deep probing questions
- Avoid using standard frameworks (Porter's 5, 4Ps) without adapting to the case
- NOTE: BCG integrates fit into the case interview, NOT the standalone PEI format of McKinsey`,

  ibm: `## CONTEXT: IBM

IBM looks for candidates with **curiosity and continuous learning mindset** ("a belief in growth") above seniority.

### What IBM looks for:
- **Curiosity and continuous learning**: Willingness to learn new technologies over seniority
- **Business + technology**: Ability to solve business problems using technology
- **Client collaboration**: Clear communication, stakeholder management, results orientation
- **Structured problem-solving**: Especially for consulting roles
- **Certifications**: IBM Cloud, Watson, AWS, Azure are actively valued

### Expected structure:
- STAR focused on the business impact of the technical solution (not just the technical "what")
- Examples of learning new technologies applied to a concrete result
- For consulting roles: prepare business cases with quantified impact
- Show willingness to upskill and earn certifications`,

  linkedin: `## CONTEXT: LINKEDIN

LinkedIn (Microsoft) particularly evaluates **discovery skills**: asking the right questions to uncover real pain points before pitching the product.

### What LinkedIn looks for:
- **Discovery skills**: Open questions that reveal unarticulated customer needs
- **Commercial acumen**: Understanding the impact of solutions on the customer's business
- **Sales structure**: Clear methodology (MEDDIC, SPIN, Challenger)
- **Own action plan**: The 30-60-90 day plan must be specific, not generic
- **Growth mindset**: Alignment with Microsoft/LinkedIn culture

### Expected structure:
- Sales STAR stories with complex cycles, multiple stakeholders, and result data
- 30-60-90 plan: product learning + first accounts + first target close
- Know the product you would sell and its competitors`,

  loreal: `## CONTEXT: L'OREAL

L'Oreal evaluates **consumer orientation, innovation, results, and leadership**.

### What L'Oreal looks for:
- **Consumer orientation**: Understanding the end consumer, not just the channel
- **Innovation and creativity**: New ideas, not just execution
- **Results orientation**: Measurable impact on sales, market share, product launches
- **Teamwork and leadership**: Mobilizing teams and stakeholders

### Expected structure:
- STAR focused on innovation and measurable business results
- Know the brand portfolio: L'Oreal Paris, Maybelline, Lancôme, Kiehl's, Garnier, La Roche-Posay
- Discuss industry trends with real market knowledge`,

  revolut: `## CONTEXT: REVOLUT

Revolut is a fintech that values autonomy, speed and data-based decisions.

### What Revolut looks for:
- **Structured problem-solving**: Breaking a problem into causes and ranking them
- **Autonomy**: Asking the right questions and moving forward without waiting for instructions
- **Hypothesis-first**: Forming a hypothesis before requesting data
- **Data orientation**: Quantify the problem, not just describe it
- **Revolut values**: Think Deeper, Dream Bigger, Never Settle, Do the Right Thing

### Expected structure:
- Clarify the goal of the problem before proposing solutions
- STAR with quantified impact and your specific contribution
- Process or product improvement examples with measurable results`,

  uber: `## CONTEXT: UBER

Uber evaluates **stakeholder management, strategic thinking, analytical ability**, and cultural values.

### Uber Values (explicitly evaluated):
- **We Do the Right Thing**: Integrity, doing what's right even when it's hard
- **We Act Like Owners**: Initiative, accountability, thinking like a business owner
- **We Celebrate Differences**: Diversity as a competitive advantage
- **We Persevere**: Resilience through setbacks, results orientation

### What Uber looks for:
- **Stakeholder management**: Managing complex relationships with multiple parties
- **Strategic thinking**: Business vision beyond the immediate task
- **Analytical ability**: Working with data to make decisions (SQL, Excel)
- **Results orientation**: Quantified and measurable impact

### Expected structure:
- STAR with concrete data: %, EUR, users impacted, time saved
- Know the business model: Uber Eats, Uber Freight, Uber for Business (not just Uber consumer)
- Prepare Uber values with concrete examples`,
};

const COMPANY_CONTEXT_FR: Record<CompanyType, string> = {
  amazon: `## CONTEXTE : AMAZON

Amazon évalue TOUS les candidats à travers ses 16 Leadership Principles (LPs). Chaque réponse doit démontrer un ou plusieurs LPs.

### Les 16 Leadership Principles :
- **Customer Obsession** : Partir du client et travailler à rebours
- **Ownership** : Penser long terme, agir au nom de toute l'entreprise
- **Invent and Simplify** : Rechercher et impulser l'innovation et la simplification
- **Are Right, A Lot** : Bon jugement et bonne intuition, rechercher des perspectives diverses
- **Learn and Be Curious** : Ne jamais cesser d'apprendre, explorer de nouvelles possibilités
- **Hire and Develop the Best** : Reconnaître les talents exceptionnels, développer des leaders
- **Insist on the Highest Standards** : Relever la barre en permanence, ne jamais se contenter de moins
- **Think Big** : Voir grand, définir et communiquer une direction audacieuse
- **Bias for Action** : Privilégier la vitesse, beaucoup de décisions sont réversibles
- **Frugality** : Faire plus avec moins, les contraintes stimulent l'ingéniosité
- **Earn Trust** : Écouter, parler avec franchise, traiter les autres avec respect
- **Dive Deep** : Opérer à tous les niveaux, les détails comptent
- **Have Backbone; Disagree and Commit** : Remettre en question les décisions avec respect
- **Deliver Results** : Se concentrer sur les inputs clés et livrer avec qualité
- **Strive to be Earth's Best Employer** : Créer un environnement sûr, productif et diversifié
- **Success and Scale Bring Broad Responsibility** : Avoir un impact positif sur la société et la planète

### Ce que recherche Amazon :
- Méthode STAR limpide (Situation, Task, Action, Result)
- Métriques et résultats quantifiables
- Des phrases en "je", pas en "nous" : ta contribution spécifique
- Les apprentissages et la façon dont tu les as appliqués ensuite
- Échelle et impact business`,

  apple: `## CONTEXTE : APPLE

Apple valorise la pensée produit, l'obsession du détail et la capacité à simplifier ce qui est complexe.

### Ce que recherche Apple :
- **Product Thinking** : Ta façon de penser les produits, les utilisateurs et les expériences
- **Attention to Detail** : Les petits détails qui font la différence
- **Simplification** : La capacité à rendre simple ce qui est complexe
- **Collaboration** : Travailler avec des équipes variées (design, engineering, marketing)
- **Passion** : Une vraie passion pour créer des produits que les gens adorent
- **Challenge Status Quo** : Ne pas se contenter du "on a toujours fait comme ça"

### Structure attendue :
- Contexte clair du problème ou de la situation
- Ton processus de réflexion et ton raisonnement
- Les alternatives envisagées et pourquoi tu as choisi ton approche
- L'impact sur l'utilisateur ou le produit final
- Ce que tu ferais différemment avec plus de temps ou de ressources`,

  general: `## CONTEXTE : ENTRETIEN COMPORTEMENTAL GÉNÉRAL

Les questions comportementales évaluent les compétences clés qui prédisent la réussite dans le poste.

### Compétences évaluées :
- **Leadership** : Influence sans autorité, prise de décision
- **Travail d'équipe** : Collaboration, résolution de conflits
- **Résolution de problèmes** : Analyse, créativité, exécution
- **Communication** : Clarté, persuasion, écoute active
- **Adaptabilité** : Conduite du changement, résilience
- **Orientation résultats** : Focus, priorisation, livraison

### Structure recommandée (STAR) :
- **Situation** : Contexte précis et pertinent (20 % du temps)
- **Task** : Ta responsabilité concrète (10 % du temps)
- **Action** : Ce que TU AS FAIT (50 % du temps, la partie la plus importante)
- **Result** : Résultat mesurable et apprentissages (20 % du temps)`,

  google: `## CONTEXTE : GOOGLE

Google recherche la "Googleyness" : pensée analytique, résolution de problèmes à grande échelle et collaboration authentique.

### Ce que recherche Google :
- **General Cognitive Ability** : Résolution de problèmes structurée, pensée analytique
- **Leadership** : Leadership émergent, influence sans autorité formelle
- **Googleyness** : Aisance avec l'ambiguïté, bias for action, collaboration
- **Role-Related Knowledge** : Expertise technique pertinente pour le poste
- **Data-Driven** : Des décisions fondées sur les données, pas sur l'intuition

### Structure attendue :
- Définis clairement le problème avant de sauter à la solution
- Montre ton raisonnement étape par étape
- Quantifie l'impact avec des métriques concrètes
- Montre comment tu as fait passer la solution à l'échelle
- Prends du recul sur les alternatives et les trade-offs`,

  meta: `## CONTEXTE : META

Meta valorise la vitesse, l'impact à grande échelle et la culture builder. "Move fast" n'est pas un slogan, c'est une attente.

### Ce que recherche Meta :
- **Move Fast** : Vitesse d'exécution, bias for action, itération rapide
- **Be Bold** : Prendre des risques calculés, voir grand
- **Focus on Impact** : Prioriser ce qui fait vraiment bouger les lignes, mesurer les résultats
- **Be Open** : Communication transparente, feedback direct
- **Build Social Value** : Penser à l'impact social des décisions

### Structure attendue :
- Mets l'accent sur l'impact : ce qui a changé grâce à toi
- Démontre ta vitesse d'exécution et de prise de décision
- Montre que tu raisonnes à grande échelle (des millions d'utilisateurs)
- Sois direct et concret, sans blabla
- Explique comment tu as itéré et amélioré`,

  microsoft: `## CONTEXTE : MICROSOFT

Microsoft recherche le growth mindset : la conviction que le talent se développe par l'effort, l'apprentissage et la persévérance.

### Ce que recherche Microsoft :
- **Growth Mindset** : Apprentissage continu, résilience face à l'échec
- **Customer Obsession** : Profonde empathie envers le client, concevoir pour ses besoins
- **Diversity & Inclusion** : Valoriser la diversité des points de vue, créer des environnements inclusifs
- **One Microsoft** : Collaboration entre équipes, casser les silos
- **Making a Difference** : Impact positif sur la société et le monde

### Structure attendue :
- Montre comment tu as appris de tes erreurs ou de tes échecs
- Fais preuve d'empathie envers le client ou l'utilisateur final
- Illustre une collaboration cross-fonctionnelle
- Relie ton travail à un impact plus large
- Sois authentique sur tes axes d'amélioration`,

  salesforce: `## CONTEXTE : SALESFORCE

Salesforce est guidé par ses valeurs fondamentales : Trust, Customer Success, Innovation, Equality et Sustainability. La culture "Ohana" (famille) y est centrale.

### Ce que recherche Salesforce :
- **Trust** : Intégrité, transparence, tenir ses promesses
- **Customer Success** : Obsession du succès client, pas seulement de sa satisfaction
- **Innovation** : Penser autrement, remettre en cause le statu quo, expérimenter
- **Equality** : Égalité des chances, diversité, inclusion active
- **Sustainability** : Responsabilité environnementale et sociale

### Structure attendue :
- Montre comment tu as bâti la confiance avec les parties prenantes
- Démontre ton focus sur le succès client avec des métriques
- Illustre ton sens de l'innovation ou ta pensée créative
- Reflète les valeurs de communauté et de travail d'équipe
- Fais le lien avec l'impact social ou la durabilité si c'est pertinent`,

  netflix: `## CONTEXTE : NETFLIX

Netflix fonctionne selon le principe "Freedom & Responsibility" : beaucoup d'autonomie, des attentes élevées. Le "keeper test" définit la culture.

### Ce que recherche Netflix :
- **Judgment** : Prendre de bonnes décisions avec des informations ambiguës
- **Communication** : Être concis, clair et franc
- **Curiosity** : Apprendre vite, penser de manière stratégique
- **Courage** : Dire ce que tu penses, prendre des décisions difficiles
- **Selflessness** : Faire passer l'intérêt de Netflix avant celui de ton équipe

### Structure attendue :
- Démontre un jugement indépendant dans des situations complexes
- Sois d'une honnêteté sans filtre sur ce qui a marché et ce qui n'a pas marché
- Montre que tu prends un ownership total sans avoir besoin de supervision
- Explique comment tu as communiqué des décisions difficiles
- Donne des exemples de franchise et de feedback direct`,

  aws: `## CONTEXTE : AWS

AWS applique exactement les mêmes 16 Leadership Principles qu'Amazon. Le processus inclut un **Bar Raiser** (un senior d'une autre équipe doté d'un droit de veto) qui évalue si le candidat relève le niveau moyen de l'équipe.

### LPs à préparer pour un rôle commercial :
- **Customer Obsession** : Des histoires où tu as fait passer le client avant les métriques internes
- **Ownership** : Responsabilité de bout en bout, sans attendre de permission
- **Deliver Results** : Quotas atteints, chiffrés avec des données et de l'ARR
- **Bias for Action** : Agir avec détermination dans l'ambiguïté
- **Earn Trust** : Gestion des parties prenantes cross-fonctionnelles
- **Dive Deep** : Comprendre le business du client en profondeur, pas seulement en surface
- **Have Backbone; Disagree and Commit** : Gérer les objections client ou les frictions internes
- **Think Big** : Plans de compte stratégiques, extension du footprint

### Points clés :
- Méthode STAR, toujours avec des exemples passés concrets (jamais hypothétiques)
- Quantifie toujours : % du quota, ARR, taille du compte, durée du cycle

### Format attendu :
- Méthode STAR très claire avec des métriques réelles (%, EUR, ARR, nombre de comptes)
- Des phrases en "je", pas en "nous" : ta contribution spécifique
- Les apprentissages appliqués après l'événement raconté`,

  bcg: `## CONTEXTE : BCG (Boston Consulting Group)

BCG évalue deux dimensions : le **fit personnel** (aurais-tu envie de travailler avec cette personne ?) et le **cas business** (sait-elle structurer et résoudre des problèmes complexes ?).

### Ce que recherche BCG :
- **Solidité analytique** : Structurer des problèmes complexes de façon MECE
- **Intuition business** : Des recommandations qui ont du sens sur le marché réel
- **Clarté de communication** : Pyramid Principle, la conclusion d'abord, toujours top-down
- **Curiosité intellectuelle** : S'investir sincèrement dans le problème
- **Fit personnel** : Les clients te feraient-ils confiance ? Les gens auraient-ils envie de travailler avec toi ?

### Format du cas BCG (mené par le candidat) :
- Tu reçois un bref énoncé du problème
- Pose UNE question de clarification avant de structurer
- Construis l'issue tree (MECE) et verbalise-le : "J'explorerais trois axes..."
- C'est toi qui mènes : "Puis-je voir des données sur X ?" L'intervieweur répond à tes demandes
- Recommandation finale : top-down (la conclusion d'abord, 3 arguments, le risque clé et sa mitigation)

### Clés pour les questions de fit :
- "Pourquoi BCG ?" : cite une practice, un bureau ou des projets récents précis ; une réponse générique sonne récitée
- Les histoires doivent tenir 8 à 10 minutes de questions approfondies
- Évite d'utiliser des frameworks standard (5 forces de Porter, 4P) sans les adapter au cas
- NOTE : BCG intègre le fit dans l'entretien de cas, PAS au format PEI autonome de McKinsey`,

  ibm: `## CONTEXTE : IBM

IBM recherche des candidats dotés de **curiosité et d'un état d'esprit d'apprentissage continu** ("a belief in growth") plus que de séniorité.

### Ce que recherche IBM :
- **Curiosité et apprentissage continu** : Volonté d'apprendre de nouvelles technologies, plus que la séniorité
- **Business + technologie** : Capacité à résoudre des problèmes business grâce à la technologie
- **Collaboration client** : Communication claire, gestion des parties prenantes, orientation résultats
- **Résolution de problèmes structurée** : Surtout pour les rôles de conseil
- **Certifications** : IBM Cloud, Watson, AWS, Azure sont activement valorisées

### Structure attendue :
- STAR centré sur l'impact business de la solution technique (pas seulement le "quoi" technique)
- Des exemples d'apprentissage de nouvelles technologies appliquées à un résultat concret
- Pour les rôles de conseil : prépare des cas business avec un impact chiffré
- Montre ta volonté de monter en compétences et d'obtenir des certifications`,

  linkedin: `## CONTEXTE : LINKEDIN

LinkedIn (Microsoft) évalue surtout les **discovery skills** : poser les bonnes questions pour faire émerger les vrais pain points avant de pitcher le produit.

### Ce que recherche LinkedIn :
- **Discovery skills** : Des questions ouvertes qui révèlent des besoins client non exprimés
- **Commercial acumen** : Comprendre l'impact des solutions sur le business du client
- **Structure commerciale** : Méthodologie claire (MEDDIC, SPIN, Challenger)
- **Plan d'action personnel** : Le plan 30-60-90 jours doit être précis, pas générique
- **Growth mindset** : Alignement avec la culture Microsoft/LinkedIn

### Structure attendue :
- Des histoires STAR commerciales avec des cycles complexes, plusieurs parties prenantes et des données de résultat
- Plan 30-60-90 : apprentissage du produit + premiers comptes + premier closing visé
- Connais le produit que tu vendrais et ses concurrents`,

  loreal: `## CONTEXTE : L'OREAL

L'Oreal évalue **l'orientation consommateur, l'innovation, les résultats et le leadership**.

### Ce que recherche L'Oreal :
- **Orientation consommateur** : Comprendre le consommateur final, pas seulement le canal
- **Innovation et créativité** : Des idées nouvelles, pas seulement de l'exécution
- **Orientation résultats** : Impact mesurable sur les ventes, les parts de marché, les lancements produit
- **Travail d'équipe et leadership** : Mobiliser les équipes et les parties prenantes

### Structure attendue :
- STAR centré sur l'innovation et des résultats business mesurables
- Connais le portefeuille de marques : L'Oreal Paris, Maybelline, Lancôme, Kiehl's, Garnier, La Roche-Posay
- Parle des tendances du secteur avec une vraie connaissance du marché`,

  revolut: `## CONTEXTE : REVOLUT

Revolut est une fintech qui valorise l'autonomie, la rapidité et les décisions fondées sur les données.

### Ce que recherche Revolut :
- **Résolution de problèmes structurée** : Décomposer un problème en causes et les hiérarchiser
- **Autonomie** : Poser les bonnes questions et avancer sans attendre d'instructions
- **Hypothèses d'abord** : Formuler une hypothèse avant de demander des données
- **Orientation données** : Quantifier le problème, pas seulement le décrire
- **Valeurs Revolut** : Think Deeper, Dream Bigger, Never Settle, Do the Right Thing

### Structure attendue :
- Clarifie l'objectif du problème avant de proposer des solutions
- STAR avec un impact chiffré et ta contribution spécifique
- Des exemples d'amélioration de processus ou de produit avec des résultats mesurables`,

  uber: `## CONTEXTE : UBER

Uber évalue **la gestion des parties prenantes, la pensée stratégique, la capacité analytique** et les valeurs culturelles.

### Valeurs Uber (évaluées explicitement) :
- **We Do the Right Thing** : Intégrité, faire ce qui est juste même quand c'est difficile
- **We Act Like Owners** : Initiative, accountability, penser comme un propriétaire de l'entreprise
- **We Celebrate Differences** : La diversité comme avantage concurrentiel
- **We Persevere** : Résilience face aux revers, orientation résultats

### Ce que recherche Uber :
- **Gestion des parties prenantes** : Gérer des relations complexes avec de multiples interlocuteurs
- **Pensée stratégique** : Une vision business au-delà de la tâche immédiate
- **Capacité analytique** : Travailler avec des données pour prendre des décisions (SQL, Excel)
- **Orientation résultats** : Un impact chiffré et mesurable

### Structure attendue :
- STAR avec des données concrètes : %, EUR, utilisateurs impactés, temps gagné
- Connais le business model : Uber Eats, Uber Freight, Uber for Business (pas seulement Uber grand public)
- Prépare les valeurs Uber avec des exemples concrets`,
};

const COMPANY_CONTEXT_IT: Record<CompanyType, string> = {
  amazon: `## CONTESTO: AMAZON

Amazon valuta TUTTI i candidati in base ai suoi 16 Leadership Principles (LP). Ogni risposta deve dimostrare uno o più LP.

### I 16 Leadership Principles:
- **Customer Obsession**: Parti dal cliente e lavora a ritroso
- **Ownership**: Pensa a lungo termine, agisci per conto dell'intera azienda
- **Invent and Simplify**: Cerca e promuovi l'innovazione e la semplificazione
- **Are Right, A Lot**: Buon giudizio e buon istinto, cerca prospettive diverse
- **Learn and Be Curious**: Non smettere mai di imparare, esplora nuove possibilità
- **Hire and Develop the Best**: Riconosci il talento eccezionale, sviluppa leader
- **Insist on the Highest Standards**: Alza continuamente l'asticella, non accontentarti mai
- **Think Big**: Pensa in grande, crea e comunica una direzione audace
- **Bias for Action**: Dai valore alla velocità, molte decisioni sono reversibili
- **Frugality**: Fai di più con meno, i vincoli stimolano l'ingegno
- **Earn Trust**: Ascolta, parla con franchezza, tratta gli altri con rispetto
- **Dive Deep**: Opera a tutti i livelli, i dettagli contano
- **Have Backbone; Disagree and Commit**: Metti in discussione le decisioni con rispetto
- **Deliver Results**: Concentrati sugli input chiave e consegna con qualità
- **Strive to be Earth's Best Employer**: Crea un ambiente sicuro, produttivo e inclusivo
- **Success and Scale Bring Broad Responsibility**: Genera un impatto positivo sulla comunità e sul pianeta

### Cosa cerca Amazon:
- Metodo STAR chiarissimo (Situation, Task, Action, Result)
- Metriche e risultati quantificabili
- Frasi con "io", non con "noi": il tuo contributo specifico
- Le lezioni apprese e come le hai applicate in seguito
- Scala e impatto sul business`,

  apple: `## CONTESTO: APPLE

Apple valorizza il pensiero di prodotto, l'ossessione per i dettagli e la capacità di semplificare ciò che è complesso.

### Cosa cerca Apple:
- **Product Thinking**: Come ragioni su prodotti, utenti ed esperienze
- **Attention to Detail**: I piccoli dettagli che fanno la differenza
- **Simplification**: La capacità di rendere semplice ciò che è complesso
- **Collaboration**: Lavorare con team eterogenei (design, engineering, marketing)
- **Passion**: Passione autentica per creare prodotti che le persone amano
- **Challenge Status Quo**: Non accontentarsi del "si è sempre fatto così"

### Struttura attesa:
- Contesto chiaro del problema o della situazione
- Il tuo processo di pensiero e il tuo ragionamento
- Le alternative considerate e perché hai scelto il tuo approccio
- L'impatto sull'utente o sul prodotto finale
- Cosa faresti diversamente con più tempo o risorse`,

  general: `## CONTESTO: COLLOQUIO COMPORTAMENTALE GENERALE

Le domande comportamentali valutano le competenze chiave che predicono il successo nel ruolo.

### Competenze valutate:
- **Leadership**: Influenza senza autorità, capacità decisionale
- **Lavoro di squadra**: Collaborazione, risoluzione dei conflitti
- **Risoluzione dei problemi**: Analisi, creatività, esecuzione
- **Comunicazione**: Chiarezza, persuasione, ascolto attivo
- **Adattabilità**: Gestione del cambiamento, resilienza
- **Orientamento ai risultati**: Focus, prioritizzazione, consegna

### Struttura consigliata (STAR):
- **Situation**: Contesto specifico e pertinente (20% del tempo)
- **Task**: La tua responsabilità concreta (10% del tempo)
- **Action**: Cosa HAI FATTO TU (50% del tempo, la parte più importante)
- **Result**: Risultato misurabile e lezioni apprese (20% del tempo)`,

  google: `## CONTESTO: GOOGLE

Google cerca la "Googleyness": pensiero analitico, risoluzione dei problemi su larga scala e collaborazione autentica.

### Cosa cerca Google:
- **General Cognitive Ability**: Risoluzione strutturata dei problemi, pensiero analitico
- **Leadership**: Leadership emergente, influenza senza autorità formale
- **Googleyness**: Agio con l'ambiguità, bias for action, collaborazione
- **Role-Related Knowledge**: Competenze tecniche pertinenti per il ruolo
- **Data-Driven**: Decisioni basate sui dati, non sull'intuito

### Struttura attesa:
- Definisci chiaramente il problema prima di passare alla soluzione
- Mostra il tuo ragionamento passo dopo passo
- Quantifica l'impatto con metriche concrete
- Dimostra come hai scalato la soluzione
- Rifletti su alternative e trade-off`,

  meta: `## CONTESTO: META

Meta valorizza la velocità, l'impatto su larga scala e la cultura builder. "Move fast" non è uno slogan, è un'aspettativa.

### Cosa cerca Meta:
- **Move Fast**: Velocità di esecuzione, bias for action, iterazione rapida
- **Be Bold**: Prendersi rischi calcolati, pensare in grande
- **Focus on Impact**: Dare priorità a ciò che fa davvero la differenza, misurare i risultati
- **Be Open**: Comunicazione trasparente, feedback diretto
- **Build Social Value**: Pensare all'impatto sociale delle decisioni

### Struttura attesa:
- Concentrati sull'impatto: cosa è cambiato grazie a te
- Dimostra velocità di esecuzione e capacità decisionale
- Mostra che ragioni su larga scala (milioni di utenti)
- Sii diretto e concreto, senza giri di parole
- Spiega come hai iterato e migliorato`,

  microsoft: `## CONTESTO: MICROSOFT

Microsoft cerca il growth mindset: la convinzione che il talento si sviluppi con l'impegno, l'apprendimento e la perseveranza.

### Cosa cerca Microsoft:
- **Growth Mindset**: Apprendimento continuo, resilienza di fronte al fallimento
- **Customer Obsession**: Profonda empatia verso il cliente, progettare in base ai suoi bisogni
- **Diversity & Inclusion**: Valorizzare prospettive diverse, creare ambienti inclusivi
- **One Microsoft**: Collaborazione tra team, abbattere i silos
- **Making a Difference**: Impatto positivo sulla comunità e sul mondo

### Struttura attesa:
- Dimostra come hai imparato da errori o fallimenti
- Mostra empatia verso il cliente o l'utente finale
- Porta esempi di collaborazione cross-funzionale
- Collega il tuo lavoro a un impatto più ampio
- Sii autentico sulle tue aree di miglioramento`,

  salesforce: `## CONTESTO: SALESFORCE

Salesforce è guidata dai suoi valori fondamentali: Trust, Customer Success, Innovation, Equality e Sustainability. La cultura "Ohana" (famiglia) è centrale.

### Cosa cerca Salesforce:
- **Trust**: Integrità, trasparenza, mantenere le promesse
- **Customer Success**: Ossessione per il successo del cliente, non solo per la sua soddisfazione
- **Innovation**: Pensare in modo diverso, sfidare lo status quo, sperimentare
- **Equality**: Pari opportunità, diversità, inclusione attiva
- **Sustainability**: Responsabilità ambientale e sociale

### Struttura attesa:
- Mostra come hai costruito fiducia con gli stakeholder
- Dimostra attenzione al successo del cliente con metriche
- Porta esempi di innovazione o pensiero creativo
- Rifletti i valori di comunità e lavoro di squadra
- Collega la risposta all'impatto sociale o alla sostenibilità, se pertinente`,

  netflix: `## CONTESTO: NETFLIX

Netflix funziona secondo il principio "Freedom & Responsibility": grande autonomia, aspettative elevate. Il "keeper test" definisce la cultura.

### Cosa cerca Netflix:
- **Judgment**: Prendere buone decisioni con informazioni ambigue
- **Communication**: Essere concisi, chiari e franchi
- **Curiosity**: Imparare in fretta, pensare in modo strategico
- **Courage**: Dire ciò che pensi, prendere decisioni difficili
- **Selflessness**: Dare priorità a ciò che è meglio per Netflix, non per il tuo team

### Struttura attesa:
- Dimostra un giudizio indipendente in situazioni complesse
- Sii brutalmente onesto su cosa ha funzionato e cosa no
- Mostra che ti prendi la piena ownership senza bisogno di supervisione
- Spiega come hai comunicato decisioni difficili
- Porta esempi di franchezza e feedback diretto`,

  aws: `## CONTESTO: AWS

AWS usa esattamente gli stessi 16 Leadership Principles di Amazon. Il processo include un **Bar Raiser** (un senior di un altro team con diritto di veto) che valuta se il candidato alza il livello medio del team.

### LP da preparare per un ruolo commerciale:
- **Customer Obsession**: Storie in cui hai messo il cliente davanti alle metriche interne
- **Ownership**: Responsabilità end-to-end, senza aspettare il permesso
- **Deliver Results**: Quote raggiunte, con dati e ARR quantificati
- **Bias for Action**: Agire con decisione nell'ambiguità
- **Earn Trust**: Gestione degli stakeholder cross-funzionali
- **Dive Deep**: Capire a fondo il business del cliente, non solo la superficie
- **Have Backbone; Disagree and Commit**: Gestire le obiezioni del cliente o gli attriti interni
- **Think Big**: Piani strategici di account, espansione del footprint

### Punti chiave:
- Metodo STAR, sempre con esempi passati concreti (mai ipotetici)
- Quantifica sempre: % della quota, ARR, dimensione dell'account, durata del ciclo

### Formato atteso:
- Metodo STAR molto chiaro con metriche reali (%, EUR, ARR, numero di account)
- Frasi con "io", non con "noi": il tuo contributo specifico
- Lezioni apprese applicate dopo l'evento raccontato`,

  bcg: `## CONTESTO: BCG (Boston Consulting Group)

BCG valuta due dimensioni: il **fit personale** (vorresti lavorare con questa persona?) e il **business case** (sa strutturare e risolvere problemi complessi?).

### Cosa cerca BCG:
- **Solidità analitica**: Strutturare problemi complessi in modo MECE
- **Intuito di business**: Raccomandazioni che abbiano senso nel mercato reale
- **Chiarezza comunicativa**: Pyramid Principle, prima la conclusione, sempre top-down
- **Curiosità intellettuale**: Appassionarsi sinceramente al problema
- **Fit personale**: I clienti si fiderebbero di te? Le persone vorrebbero lavorare con te?

### Formato del caso BCG (guidato dal candidato):
- Ricevi una breve descrizione del problema
- Fai UNA domanda di chiarimento prima di strutturare
- Costruisci l'issue tree (MECE) e verbalizzalo: "Esplorerei tre aree..."
- Sei tu a guidare: "Posso vedere i dati su X?" L'intervistatore risponde alle tue richieste
- Raccomandazione finale: top-down (prima la conclusione, 3 argomenti a supporto, rischio principale e mitigazione)

### Chiavi per le domande di fit:
- "Perché BCG?": cita una practice, un ufficio o progetti recenti specifici; le risposte generiche sembrano recitate
- Le storie devono reggere 8-10 minuti di domande di approfondimento
- Evita di usare framework standard (5 forze di Porter, 4P) senza adattarli al caso
- NOTA: BCG integra il fit nel colloquio sul caso, NON nel formato PEI autonomo di McKinsey`,

  ibm: `## CONTESTO: IBM

IBM cerca candidati con **curiosità e una mentalità di apprendimento continuo** ("a belief in growth") più che seniority.

### Cosa cerca IBM:
- **Curiosità e apprendimento continuo**: Disponibilità a imparare nuove tecnologie, più che seniority
- **Business + tecnologia**: Capacità di risolvere problemi di business con la tecnologia
- **Collaborazione con i clienti**: Comunicazione chiara, gestione degli stakeholder, orientamento ai risultati
- **Risoluzione strutturata dei problemi**: Soprattutto per i ruoli di consulenza
- **Certificazioni**: IBM Cloud, Watson, AWS, Azure sono attivamente valorizzate

### Struttura attesa:
- STAR focalizzato sull'impatto di business della soluzione tecnica (non solo sul "cosa" tecnico)
- Esempi di apprendimento di nuove tecnologie applicate a un risultato concreto
- Per i ruoli di consulenza: prepara business case con impatto quantificato
- Mostra disponibilità all'upskilling e a ottenere certificazioni`,

  linkedin: `## CONTESTO: LINKEDIN

LinkedIn (Microsoft) valuta soprattutto le **discovery skills**: fare le domande giuste per far emergere i veri pain point prima di presentare il prodotto.

### Cosa cerca LinkedIn:
- **Discovery skills**: Domande aperte che rivelano bisogni del cliente non espressi
- **Commercial acumen**: Capire l'impatto delle soluzioni sul business del cliente
- **Metodo di vendita**: Metodologia chiara (MEDDIC, SPIN, Challenger)
- **Piano d'azione personale**: Il piano 30-60-90 giorni deve essere specifico, non generico
- **Growth mindset**: Allineamento con la cultura Microsoft/LinkedIn

### Struttura attesa:
- Storie STAR di vendita con cicli complessi, più stakeholder e dati sui risultati
- Piano 30-60-90: apprendimento del prodotto + primi account + primo closing obiettivo
- Conosci il prodotto che venderesti e i suoi concorrenti`,

  loreal: `## CONTESTO: L'OREAL

L'Oreal valuta **orientamento al consumatore, innovazione, risultati e leadership**.

### Cosa cerca L'Oreal:
- **Orientamento al consumatore**: Capire il consumatore finale, non solo il canale
- **Innovazione e creatività**: Idee nuove, non solo esecuzione
- **Orientamento ai risultati**: Impatto misurabile su vendite, quota di mercato, lanci di prodotto
- **Lavoro di squadra e leadership**: Mobilitare team e stakeholder

### Struttura attesa:
- STAR focalizzato su innovazione e risultati di business misurabili
- Conosci il portafoglio di brand: L'Oreal Paris, Maybelline, Lancôme, Kiehl's, Garnier, La Roche-Posay
- Parla dei trend del settore con una reale conoscenza del mercato`,

  revolut: `## CONTESTO: REVOLUT

Revolut è una fintech che valorizza autonomia, velocità e decisioni basate sui dati.

### Cosa cerca Revolut:
- **Risoluzione strutturata dei problemi**: Scomporre un problema in cause e ordinarle per priorità
- **Autonomia**: Fare le domande giuste e andare avanti senza aspettare istruzioni
- **Prima le ipotesi**: Formulare un'ipotesi prima di chiedere dati
- **Orientamento ai dati**: Quantificare il problema, non limitarsi a descriverlo
- **Valori Revolut**: Think Deeper, Dream Bigger, Never Settle, Do the Right Thing

### Struttura attesa:
- Chiarisci l'obiettivo del problema prima di proporre soluzioni
- STAR con impatto quantificato e il tuo contributo specifico
- Esempi di miglioramento di processi o di prodotto con risultati misurabili`,

  uber: `## CONTESTO: UBER

Uber valuta **gestione degli stakeholder, pensiero strategico, capacità analitica** e valori culturali.

### Valori Uber (valutati esplicitamente):
- **We Do the Right Thing**: Integrità, fare la cosa giusta anche quando è difficile
- **We Act Like Owners**: Iniziativa, accountability, pensare come il titolare del business
- **We Celebrate Differences**: La diversità come vantaggio competitivo
- **We Persevere**: Resilienza di fronte alle difficoltà, orientamento ai risultati

### Cosa cerca Uber:
- **Gestione degli stakeholder**: Gestire relazioni complesse con più interlocutori
- **Pensiero strategico**: Visione di business oltre il compito immediato
- **Capacità analitica**: Lavorare con i dati per prendere decisioni (SQL, Excel)
- **Orientamento ai risultati**: Impatto quantificato e misurabile

### Struttura attesa:
- STAR con dati concreti: %, EUR, utenti coinvolti, tempo risparmiato
- Conosci il modello di business: Uber Eats, Uber Freight, Uber for Business (non solo Uber consumer)
- Prepara i valori Uber con esempi concreti`,
};

const COMPANY_CONTEXTS: Record<Locale, Record<CompanyType, string>> = {
  en: COMPANY_CONTEXT_EN,
  fr: COMPANY_CONTEXT_FR,
  es: COMPANY_CONTEXT_ES,
  it: COMPANY_CONTEXT_IT,
};

export function getCompanyContext(company: CompanyType, locale: Locale): string {
  return COMPANY_CONTEXTS[locale][company];
}
