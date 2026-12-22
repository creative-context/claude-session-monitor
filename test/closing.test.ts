// The closing-message rules, case by case: does a turn's last message ask you something,
// and when it does, is the question this session's own or another session's that it passes on?
// Run with `bun test`. Every text here is made up.
import { expect, test } from "bun:test";
import { acknowledges, classifyClosing, namesIn, unlinked, type Other } from "../closing.ts";

const DRAFT = "local_5d1e7a20-3b4c-4d5e-8f60-718293a4b5c6";
const BILLING = "local_1a2b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d";
const others: Other[] = [
  { sid: "cli-draft", local: DRAFT, names: ["Draft review 58"] },
  { sid: "cli-billing", local: BILLING, names: ["billing-api: retry rules", "/tmp/demo"] },
  { sid: "cli-notes", local: "local_9f8e7d6c-1111-4222-8333-444455556666", names: ["Meeting notes"] },
];
// The same sessions as the server knows them when it has no app file for billing: only a
// title and a folder.
const byName: Other[] = [{ sid: "cli-billing", names: ["Retry rules", "billing-api"] }];
const link = `[Draft review 58](#${DRAFT})`;

type Row = {
  text: string;
  // asks: a question or request for you, this session's own. done: nothing for you here.
  // relayed: a question this session passes on from another one, which you answer there.
  is: "asks" | "done" | "relayed";
  ask?: string | RegExp; // what the card says (askText)
  relayed?: string[];
  others?: Other[];
  own?: string[]; // this session's own names
};

const rows: [string, Row][] = [
  // Ordinary "done" closings that look like asks.
  ["Spanish third person: elige", { text: "Listo, quedó el cambio. El servidor elige el puerto libre al arrancar.", is: "done" }],
  ["Spanish third person: decide", { text: "Listo, quedó el cambio. El servidor decide el puerto libre al arrancar.", is: "done" }],
  ["Spanish third person: aprueba", { text: "Listo, quedó el cambio. El servidor aprueba el puerto libre al arrancar.", is: "done" }],
  ["Spanish third person: escoge", { text: "Listo, quedó el cambio. El servidor escoge el puerto libre al arrancar.", is: "done" }],
  ["Spanish third person: confirma", { text: "Corrí las pruebas. El reporte confirma que el caché ya no se queda viejo.", is: "done" }],
  ["the logs tell me", { text: "Done. The logs tell me the cache was stale, so I cleared it.", is: "done" }],
  ["a rhetorical why, then its answer", { text: "Encontré el bug. ¿Por qué fallaba? La regla estaba en otra hoja.", is: "done" }],
  ["a rhetorical what, then its answer", { text: "Ya quedó. ¿Qué cambió? Solo el orden de las columnas.", is: "done" }],
  ["a rhetorical why in English", { text: "Fixed. Why did it fail? The cache key changed between builds.", is: "done" }],
  ["a question answered with a yes", { text: "Lo revisé otra vez. ¿Funcionó? Sí, ya pasa la prueba.", is: "done" }],
  ["que prefieres in a report", { text: "Quedó con el tono que prefieres.", is: "done" }],
  ["quieres que as a relative clause", { text: "Lo dejé como quieres que quede, con el título arriba.", is: "done" }],
  ["I couldn't approve", { text: "I couldn't approve the PR myself, so it stays open for review.", is: "done" }],
  ["someone else will approve", { text: "The reviewer will approve it after lunch. Nothing else is pending.", is: "done" }],
  ["the user picks", { text: "Done. The user picks a slot and the invite goes out on its own.", is: "done" }],
  ["the tool decides which", { text: "Done. The tool decides which file to keep, so there's nothing to choose.", is: "done" }],
  ["lo hago yo as a plan", { text: "Lo hago yo mañana temprano, ya quedó anotado.", is: "done" }],
  ["picked which one", { text: "I kept which one compiles fastest and removed the other.", is: "done" }],
  ["a script confirms and decides", { text: "Listo. El script confirma que el puerto está libre y decide solo cuál usar.", is: "done" }],
  ["a bot picks, tomorrow", { text: "Mañana el bot elige un ganador al azar.", is: "done" }],
  ["a team decides", { text: "Note: the team decides on Friday which one ships.", is: "done" }],
  ["answered in its session already", { text: "Ya respondí las dos preguntas en su sesión.", is: "done" }],

  // Closings that ask you, and more like them.
  ["a yes/no question, then why", { text: "Quedó listo el cambio. ¿Lo subo a main? Así sale hoy y mañana ya lo ven todos.", is: "asks", ask: "¿Lo subo a main?" }],
  ["a question offering two options", { text: "Quedó el borrador. ¿Lo mando así o le cambio el tono?", is: "asks" }],
  ["dime cuál", { text: "Hay dos versiones. Dime cuál de las dos subo.", is: "asks" }],
  ["should I merge", { text: "The fix is ready on the branch. Should I merge it into main?", is: "asks" }],
  ["necesito que apruebes", { text: "Necesito que apruebes el cambio antes de publicarlo.", is: "asks" }],
  ["approve, as an imperative", { text: "The branch is ready. Approve the PR when you can and I'll merge it.", is: "asks" }],
  ["elige, as an imperative", { text: "Quedaron dos portadas. Elige una y la dejo lista.", is: "asks" }],
  ["escoge after a condition", { text: "Quedaron dos tonos. Si te late, escoge el azul y lo aplico.", is: "asks" }],
  ["tú decide", { text: "Quedó en borrador. Tú decide si lo publico hoy.", is: "asks" }],
  ["apruébalo", { text: "El PR quedó abierto. Apruébalo cuando puedas.", is: "asks" }],
  ["tell me which", { text: "Both builds pass. Tell me which one to keep.", is: "asks" }],
  ["cuál prefieres, without a question mark", { text: "Hay dos tonos, formal y cercano. Solo dime cuál prefieres.", is: "asks" }],
  ["cuál prefieres, as a question with options after it", { text: "Quedaron dos tonos. ¿Cuál prefieres? El formal suena más serio.", is: "asks" }],
  ["your go-ahead", { text: "The draft is done. I need your go-ahead before I publish it.", is: "asks" }],
  ["pick one", { text: "There are two layouts. Pick one and I'll finish it.", is: "asks" }],
  ["te toca", { text: "Ya quedó la parte del servidor. Te toca responder las dos preguntas del formulario.", is: "asks" }],
  ["quieres que, without a question mark", { text: "Quedó el borrador. Quieres que lo suba hoy", is: "asks" }],
  ["a how question with a verb in the first person", { text: "¿Cómo lo dejo, con o sin título? Así como está se ve bien.", is: "asks", ask: "¿Cómo lo dejo, con o sin título?" }],
  ["a why-not proposal", { text: "No sé si conviene. ¿Por qué no lo probamos mañana? Así vemos la carga real.", is: "asks" }],
  ["what should, then the current value", { text: "What should the default be? Right now it's 30 seconds.", is: "asks" }],
  ["confirma, as an imperative", { text: "Ya está. Confirma el PR cuando puedas.", is: "asks" }],
  ["you need to approve", { text: "The release is staged. You need to approve the deploy before it goes out.", is: "asks" }],
  ["escríbela, an imperative to do a step", { text: "Me falta la clave de la cuenta de pruebas para seguir; escríbela en la terminal cuando puedas.", is: "asks", ask: /escríbela/ }],
  ["léelos, an imperative to review", { text: "Quedaron listos los textos. Léelos antes de que los publique, sobre todo el segundo.", is: "asks", ask: /Léelos/ }],
  ["it's up to you", { text: "I think the second option is cleaner, but it's up to you.", is: "asks" }],
  ["tú decides", { text: "Las dos versiones pasan las pruebas. Tú decides cuál se queda.", is: "asks" }],
  ["the same verbs said of a script", { text: "Listo. El script lee los archivos y escribe el reporte en la carpeta.", is: "done" }],

  // The end-to-end scenarios, ported.
  ["11 a closing question", { text: "Here is the draft.\n\nIt has 180 words. ¿Lo publico en el blog? Cuando me confirmes, lo subo.", is: "asks", ask: "¿Lo publico en el blog?" }],
  ["12 a question mid-text is not the ending", { text: "Fixed it? Yes. The test passes now and the build is green.", is: "done" }],
  ["15 a request with no question mark", { text: "Quedó el borrador.\n\nSolo me falta saber si lo publicas tú o si lo publico yo. Con un \"publícalo\" lo subo.", is: "asks", ask: /me falta saber/ }],
  ["15b what's left is the session's own, not yours", { text: "Ya corrí la migración en la base de prueba. Solo falta que terminen los índices.", is: "done" }],
  ["15c what's left is yours: tell it", { text: "Ya quedó el cambio. Solo falta que me digas si lo subo.", is: "asks" }],
  ["15d what's left is your approval", { text: "Listo el PR. Solo falta que lo apruebes.", is: "asks" }],
  ["15e what's left is your confirmation", { text: "Quedaron los dos cambios. Solo falta tu confirmación.", is: "asks" }],
  ["15f what's left is your review", { text: "Abrí el PR con los ajustes. Solo falta que revises el PR.", is: "asks" }],
  ["15h what's left is yours, with a pronoun", { text: "Ya están las tres. Solo falta que la apruebes.", is: "asks" }],
  ["15i what's left is yours, plural pronoun", { text: "Subí los cambios. Solo falta que los revises.", is: "asks" }],
  ["15j what's left is a test on its own", { text: "La descarga va a la mitad. Solo falta que acabe el último archivo.", is: "done" }],
  ["15k only a word that starts like it: faltaba", { text: "Listo, actualicé el changelog. Solo faltaba eso; ya quedó todo.", is: "done" }],
  ["15l only a word that starts like it: faltan", { text: "Corrí las pruebas de unidad. Solo faltan las de integración, que corren en CI.", is: "done" }],
  ["15m only a word that starts like it: quedarme", { text: "Necesito quedarme con la versión anterior del parser, así que no la toqué.", is: "done" }],
  ["15g what's left is a build on its own", { text: "Subí el cambio. Solo falta que el build termine; te aviso.", is: "done" }],
  ["16 a courtesy closing", { text: "Publiqué el reporte y el enlace ya funciona. Si necesitas algo más, avísame.", is: "done" }],
  ["18 an old question", { text: "Escribí el borrador con los tres ejemplos. ¿Lo publico hoy?", is: "asks" }],
  ["23 an open offer for more", { text: "Ya está publicada la versión nueva. Si quieres seguir con otro ajuste, dime.", is: "done" }],
  ["24 a short anything else", { text: "El banner ya está arriba. ¿Algo más?", is: "done" }],
  ["25 an offer of one thing", { text: "Dejé el borrador listo. Si quieres que lo suba, dime.", is: "asks", ask: /lo suba/ }],
  ["26 an open offer in English", { text: "Done. Let me know if you want me to make any other changes.", is: "done" }],
  ["27 an offer of one thing in English", { text: "The draft is ready. Let me know if you want me to push it.", is: "asks", ask: /push it/ }],
  ["39 a plain done", { text: "Listo, quedó arreglado.", is: "done" }],
  ["42 dime cuál", { text: "Revisé las notas. Dime cuál lista ordeno primero.", is: "asks" }],
  ["52 all set", { text: "All set, the notes are tidy.", is: "done" }],
  ["53 a quoted question", { text: "Yes, it went out. I checked it in the chat after sending it:\n\n> Could you send an example? A screen would work.", is: "done" }],
  ["57 a question relayed from a linked session", { text: `The ${link} session can't start until you answer: which cover goes first?`, is: "relayed", relayed: ["cli-draft"] }],
  ["66 its own question beside a link", { text: `I started ${link} for the icons. Should I also push the branch?`, is: "asks", ask: "Should I also push the branch?" }],
  ["68 questions under a lead-in that relays them", { text: `La sesión ${link} te hace dos preguntas; contéstalas en esa sesión:\n\n1. ¿Quién la va a ver?\n2. ¿Qué tamaños?`, is: "relayed", relayed: ["cli-draft"] }],
  ["70 its own question after a relayed one", { text: `Aparte, ${link} te espera en esa sesión.\n\n¿Subo los cambios?`, is: "asks", ask: "¿Subo los cambios?" }],
  ["a question heading the numbered choices it ends on", { text: "Dejé listo el borrador del aviso para el equipo.\n\n**¿Qué hago?**\n1. **(Recomendada)** Mandarlo así hoy en la tarde.\n2. Mandarlo mañana con las fechas nuevas.\n3. Cambiar algún punto antes. Dime cuál.", is: "asks", ask: "¿Qué hago?" }],
  ["the same in English", { text: "The release notes are drafted.\n\nWhich should I do?\n1. Publish them now.\n2. Wait for the last fix.\n3. Change a line first. Tell me which.", is: "asks", ask: "Which should I do?" }],
  ["a question about the work heading a list of findings asks nothing", { text: "Revisé el reporte.\n\n¿Qué cambió?\n1. El total ahora suma bien.\n2. Las fechas van en orden.", is: "done" }],
  ["72 a question in a point of the closing list", { text: "Quedó terminada la primera parte.\n\n**Lo que queda:**\n1. **La segunda parte, el menú.** Es grande: de 6 a 10 rondas. ¿La arranco?\n2. **Los textos de la portada** siguen siendo propuesta mía.\n3. **Los zips son de la versión 2.0.** Si vas a mandar algo, los saco con un comando.", is: "asks", ask: "La segunda parte, el menú. ¿La arranco?" }],
  ["73 a point that needs your approval", { text: "Here's where it stands:\n\n- The build passes.\n\n- The icons need your approval before I export them.\n\n- The zips are still on 2.0. Nothing else changed. No new commits.", is: "asks", ask: /need your approval/ }],
  ["a version number inside the request", { text: "El instalador ya compila.\n\nPara etiquetar la 3.4.2 (con la 3.4.1 adentro) necesito tu visto bueno. Dejé las notas en la carpeta.", is: "asks", ask: /^Para etiquetar la 3\.4\.2 \(con la 3\.4\.1 adentro\) necesito tu visto bueno\.$/ }],
  ["74 a point that waits for your OK", { text: "Listo el cambio.\n\nPendientes:\n- Los textos nuevos esperan tu visto bueno.\n- La versión es la 2.1. El zip sigue igual. No hay commits nuevos.", is: "asks", ask: /visto bueno/ }],
  ["75 a point that only adds an option", { text: "**A tener en cuenta:**\n- **Colores:** en la portada el azul es más oscuro que en el menú. Si prefieres que coincidan, los igualo.\n- **Otras versiones:** siguen en la liga de antes.\n- **Sin commit:** no exporté nada. Estos cambios no están en commit.", is: "done" }],
  ["76 a question a point answers itself", { text: "**Qué cambió:**\n1. **¿Por qué fallaba?** La regla estaba en otra hoja de estilos.\n2. **Pruebas:** 17 de 17, en desarrollo y en build.", is: "done" }],
  ["77 a command still running", { text: "The comparison is still running. I'll tell you what it finds when it ends.", is: "done" }],
  ["81 waiting for you to choose", { text: "Quedó anotado el cambio. El correo sigue esperando que elijas versión: tal cual, o con la línea nueva.", is: "asks", ask: /elijas/ }],
  ["82 waiting for you to pick", { text: "The notes are filed. The invite is still waiting for you to pick a slot.", is: "asks" }],
  ["83 nothing waits on you", { text: "Revisé las tres sesiones. Nada espera tu respuesta.", is: "done" }],
  ["84 only if something waits", { text: "Sigo vigilando. Solo te escribo si algo espera tu respuesta y no lo has visto.", is: "done" }],

  // Another session's questions, named by its id or its short name: you answer them there.
  ["relay: short id, Spanish", { text: "Terminé el cambio del cliente. Falta que respondas las dos preguntas de billing-api en su sesión (local_1a2b3c4d).", is: "relayed", relayed: ["cli-billing"] }],
  ["relay: short id, after what's left on your side", { text: "Quedó el cambio. Lo que queda de tu lado: responder las dos preguntas de billing-api en su sesión (local_1a2b3c4d).", is: "relayed", relayed: ["cli-billing"] }],
  ["relay: full id in parentheses", { text: `Terminé. Te toca responder las dos preguntas de billing-api en su sesión (${BILLING}).`, is: "relayed", relayed: ["cli-billing"] }],
  ["relay: short name only, Spanish", { text: "Terminé el cambio. Falta que respondas las dos preguntas de billing-api en su sesión.", is: "relayed", relayed: ["cli-billing"], others: byName }],
  ["relay: short name, question form", { text: "Listo el cambio. ¿Puedes responder las dos preguntas de billing-api en su sesión?", is: "relayed", relayed: ["cli-billing"], others: byName }],
  ["relay: short id, English", { text: "The client change is done. Next, answer billing-api's two questions in its session (local_1a2b3c4d).", is: "relayed", relayed: ["cli-billing"] }],
  ["relay: short name, English", { text: "The client change is done. You still need to answer billing-api's two questions in its own session.", is: "relayed", relayed: ["cli-billing"], others: byName }],
  ["relay: a session left waiting, by its title", { text: "Terminé lo mío. La sesión Draft review 58 se quedó esperando que le digas qué portada usar.", is: "relayed", relayed: ["cli-draft"] }],
  ["relay: short name, English, waiting",{ text: "Done here. billing-api is waiting for you to answer two questions in its session.", is: "relayed", relayed: ["cli-billing"], others: byName }],
  ["not a relay: asked of itself, English", { text: `I set up ${link}. Should I open that session and start it?`, is: "asks", ask: /Should I open that session/ }],
  ["not a relay: asked of itself, Spanish", { text: `Dejé lista ${link}. ¿Abro esa sesión y la arranco?`, is: "asks", ask: /Abro esa sesión/ }],
  ["not a relay: an aside after its own question", { text: `Revisé ${link}. ¿Subo los cambios? Abre esa sesión si quieres ver el detalle.`, is: "asks", ask: /Subo los cambios/ }],
  ["not a relay: an aside after its own question, English", { text: `I reviewed ${link}. Should I push the changes? Open that session for the details.`, is: "asks", ask: /push the changes/ }],
  ["not a relay: this session's own name", { text: "Terminé el cambio. ¿Subo billing-api a main?", is: "asks", others: byName, own: ["billing-api"] }],
  ["not a relay: a name with no word of waiting", { text: "Ya quedó la parte de billing-api. ¿Subo los cambios?", is: "asks", others: byName }],

  // A question before a footer of data (label: value lines, counts, paths, a table) still asks.
  ["data footer: a test count", { text: "Listo el cambio.\n\n¿Lo subo a main?\n\nPruebas: 17 de 17 pasan.", is: "asks", ask: "¿Lo subo a main?" }],
  ["data footer: files and a table", { text: "Quedó la tabla nueva.\n\n¿La publico en la wiki?\n\nArchivos: notas/tabla.md, notas/indice.md\n\n| Columna | Antes | Ahora |\n|---|---|---|\n| Fecha | texto | fecha |", is: "asks", ask: "¿La publico en la wiki?" }],
  ["data footer: a list of facts, English", { text: "The migration script is ready.\n\nShould I run it on staging?\n\n- Branch: fix/date-columns\n- Tests: 42 of 42 pass\n- scripts/migrate.ts", is: "asks", ask: "Should I run it on staging?" }],
  ["data footer: a request before paths", { text: "Hay dos portadas listas. Dime cuál dejo.\n\nRutas: portadas/azul.png, portadas/verde.png", is: "asks", ask: /Dime cuál/ }],
  ["not a data footer: prose after the question", { text: "Listo el cambio.\n\n¿Lo subo a main?\n\nMientras tanto sigo con los textos de la portada, que todavía no me convencen.", is: "done" }],
  ["not a data footer: a long note after the question", { text: "Quedó el borrador.\n\n¿Lo mando hoy?\n\nNota: lo dejé en el tono formal porque el cercano sonaba raro con los números del trimestre.", is: "done" }],
  ["data footer after a rhetorical question", { text: "Ya quedó.\n\n¿Qué cambió?\n\nArchivos: src/menu.ts, src/menu.css", is: "done" }],

  // A question inside inline code is text, not a question.
  ["a question in inline code", { text: "Cambié `¿Lo subo?` por `Subir` en el botón.", is: "done" }],
  ["a question in inline code, English", { text: "Renamed the prompt `Are you sure?` to `Delete this file` and the test passes.", is: "done" }],
  ["inline code inside a real question", { text: "Ya compila. ¿Subo `server.ts` a main?", is: "asks", ask: "¿Subo server.ts a main?" }],
  ["inline code before a real question", { text: "Dejé el botón en `Guardar`. ¿Lo dejo así?", is: "asks", ask: "¿Lo dejo así?" }],

  // A question it sent someone else, quoted after a colon, is theirs.
  ["a question it wrote to someone", { text: "Le escribí a Marta en el canal: ¿Puedes confirmar la fecha del corte?", is: "done" }],
  ["a question it asked a team", { text: "Le pregunté al equipo de diseño: ¿Cuál de los dos íconos va en la barra?", is: "done" }],
  ["a question it replied with, English", { text: "I replied in the thread: Could you share the error log?", is: "done" }],
  ["a request it sent someone", { text: "Le mandé a Iván: confirma la hora del corte.", is: "done" }],
  ["Te escribí asks", { text: "Te escribí abajo las opciones: ¿cuál prefieres?", is: "asks", ask: /prefieres/ }],
  ["Te mandé asks", { text: "Te mandé el enlace: ¿lo abres y me dices si carga?", is: "asks", ask: /lo abres/ }],
  ["I sent you asks", { text: "I sent you two options: which one do you prefer?", is: "asks", ask: /which one/ }],
  ["I wrote the summary asks", { text: "I wrote the summary below: should I send it to the team?", is: "asks", ask: /should I send/ }],
  ["I posted the fix asks", { text: "I posted the fix: can you confirm it works on your Mac?", is: "asks", ask: /can you confirm/ }],
  ["asked someone and waits asks", { text: "Le pregunté a Marta y no contestó: ¿le escribo otra vez?", is: "asks", ask: /le escribo/ }],
  ["I asked you asks", { text: "I asked you earlier: which port do you want?", is: "asks", ask: /which port/ }],
  ["English to a third party", { text: "I asked Marta: could you share the log?", is: "done" }],
  ["English wrote to them", { text: "I wrote to them: can you resend the invoice?", is: "done" }],
  ["English replied to the vendor", { text: "I replied to the vendor: is the price final?", is: "done" }],
  ["heading before data, Spanish", { text: "Hice dos cambios. ¿El resultado?\n\nPruebas: 17 de 17 pasan.", is: "done" }],
  ["heading before data, English", { text: "Fixed. And the numbers?\n\nBefore: 4 s\nAfter: 1 s", is: "done" }],
  ["heading before data, ¿Y", { text: "¿Y las pruebas?\n\n17 de 17 pasan.", is: "done" }],
  ["real question before data", { text: "Ya quedó. ¿Lo subo a main?\n\nPruebas: 17 de 17 pasan.", is: "asks", ask: "¿Lo subo a main?" }],
  ["te pregunto: still asks", { text: "Te pregunto una cosa: ¿lo subo hoy o mañana?", is: "asks", ask: /lo subo hoy/ }],
  ["a message sent, then its own question", { text: "Le escribí a Marta para avisarle. ¿Lo subo a main?", is: "asks", ask: "¿Lo subo a main?" }],

  // Small requests, and a final rhetorical question.
  ["autorízalo", { text: "Autorízalo en la ventana cuando puedas.", is: "asks", ask: /Autorízalo/ }],
  ["ping me", { text: "The build is green. Ping me if you want it tagged.", is: "asks", ask: /Ping me/ }],
  ["autoriza said of a system", { text: "Listo. El sistema autoriza el acceso solo en horario laboral.", is: "done" }],
  ["a final rhetorical who'd-have-thought", { text: "Encontré el problema. ¿Quién iba a pensar que era el caché?", is: "done" }],
  ["a final rhetorical who'd-have-thought, English", { text: "Fixed the flaky test. Who would have thought it was the timezone?", is: "done" }],
];

for (const [name, row] of rows) {
  test(name, () => {
    const r = classifyClosing(row.text, row.others ?? others, row.own ?? []);
    const got = !r.ask ? "done" : r.relayed.length ? "relayed" : "asks";
    expect({ is: got, ask: r.askText }).toMatchObject({ is: row.is });
    if (typeof row.ask === "string") expect(r.askText).toBe(row.ask);
    else if (row.ask) expect(r.askText ?? "").toMatch(row.ask);
    if (row.relayed) expect(r.relayed).toEqual(row.relayed);
  });
}

test("a relayed session is listed among the ones that wait for you", () => {
  const r = classifyClosing(`Aparte, ${link} te espera en esa sesión.\n\n¿Subo los cambios?`, others, []);
  expect(r.relays).toEqual(["cli-draft"]);
  expect(classifyClosing("Falta que respondas las preguntas de billing-api en su sesión (local_1a2b3c4d).", others, []).relays).toEqual(["cli-billing"]);
  expect(classifyClosing(`${link} se detuvo antes de empezar. Abre esa sesión y elige la carpeta de salida.`, others, []).relays).toEqual(["cli-draft"]);
  // Only for something to do there: "if you want the detail" sends you nowhere.
  expect(classifyClosing(`Terminé las pruebas. Si quieres ver el detalle, abre esa sesión: ${link}.`, others, []).relays).toEqual([]);
  expect(classifyClosing(`The tests pass. If you want the details, open that session: ${link}.`, others, []).relays).toEqual([]);
});

// Sent to another session to act there: what you do is in that session, and this one asks
// nothing of its own (the Claude app's note on the turn may, src/desktop.ts).
test("a closing that sends you to a linked session lists it, and asks nothing", () => {
  for (const text of [
    `The ${link} session paused before its first step. Open that session and approve the plan.`,
    `${link} se detuvo antes de empezar. Abre esa sesión y elige la carpeta de salida.`,
    `Arranqué ${link} para los íconos.\n\nPara seguir, ve a la otra sesión y aprueba el plan.`,
  ]) {
    const r = classifyClosing(text, others, []);
    expect(r.ask).toBeUndefined();
    expect(r.relays).toEqual(["cli-draft"]);
  }
});

test("a linked session that waits for you to pick is listed, and this one asks nothing", () => {
  const r = classifyClosing(`La sesión del borrador espera que escojas una de las dos portadas: ${link}.\n\nAparte, las pruebas pasan.`, others, []);
  expect(r.ask).toBeUndefined();
  expect(r.relays).toEqual(["cli-draft"]);
});

test("a session it's about to start will ask you: ahead, and this one asks nothing", () => {
  const es = classifyClosing("Abrí una tarjeta para la sesión del póster. Antes de dibujar, esa sesión te va a hacer dos preguntas: el color y la portada.", others, []);
  expect(es.ask).toBeUndefined();
  expect(es.ahead).toBe(true);
  expect(classifyClosing("I left a card above to start it. The new session will ask you which colors to use.", others, []).ahead).toBe(true);
  expect(classifyClosing("La sesión te hará dos preguntas antes de arrancar.", others, []).ahead).toBe(true);
});

test("not ahead: a session it names, or no session at all", () => {
  expect(classifyClosing(`La sesión ${link} te va a preguntar qué portada usar.`, others, []).ahead).toBe(false);
  expect(classifyClosing("billing-api te va a preguntar por los permisos en su sesión.", byName, []).ahead).toBe(false);
  expect(classifyClosing("Mañana el script te va a preguntar la contraseña otra vez.", others, []).ahead).toBe(false);
  expect(classifyClosing("Listo el cambio. Las pruebas pasan.", others, []).ahead).toBe(false);
});

// A request that names a session where your next step is: the turn rules take it only when that
// session also got a message from this one, so short names and folders count here.
const short: Other[] = [
  { sid: "cli-shed", names: ["Shed", "garden"] },
  { sid: "cli-tide", names: ["Tide"] },
  { sid: "cli-draft", local: DRAFT, names: ["Draft review 58"] },
];
test("names a session by its exact title, short too, or by a link's words whatever its ID", () => {
  expect(namesIn("The order is with Shed now; approve it there.", short)).toEqual(["cli-shed"]);
  expect(namesIn("Approve it in [Shed](#local_ab12) once it shows the totals.", short)).toEqual(["cli-shed"]);
  expect(namesIn("Tide holds both sketches. Pick one when they're up.", short)).toEqual(["cli-tide"]);
  expect(namesIn(`Lee el texto en ${link}.`, short)).toEqual(["cli-draft"]);
});
test("names no session: other capitals, part of a word, or this session's own name", () => {
  expect(namesIn("Check the tide chart before we sail.", short)).toEqual([]);
  expect(namesIn("Shedding the old rows is done. Approve it?", short)).toEqual([]);
  expect(namesIn("The order is with Shed now; approve it there.", short, ["Shed"])).toEqual([]);
});
test("a card shows a session link's words alone", () => {
  expect(unlinked("Approve it in [Shed](#local_ab12) once it shows the totals.")).toBe("Approve it in Shed once it shows the totals.");
  expect(unlinked("Approve it in [Shed](localab12) once it shows the totals.")).toBe("Approve it in Shed once it shows the totals.");
  expect(unlinked("Give the OK to [Shed] in its session.")).toBe("Give the OK to [Shed] in its session.");
  expect(unlinked(undefined)).toBeUndefined();
});

const asks = rows.filter(([, r]) => r.is === "asks").length;
test(`the table holds both kinds (${asks} asks, ${rows.length - asks} not)`, () => {
  expect(asks).toBeGreaterThan(20);
  expect(rows.length - asks).toBeGreaterThan(20);
});

test("a prompt that is just an ok, or puts it off", () => {
  for (const p of ["ok", "OK!", "Ok, gracias.", "Perfecto, muchas gracias", "Got it, thanks", "👍", "👍🏽"]) expect([p, acknowledges(p)]).toEqual([p, "ok"]);
  for (const p of ["Todavía no", "todavia no, gracias", "ok, luego vemos", "Not yet", "Maybe later", "Por ahora no."]) expect([p, acknowledges(p)]).toEqual([p, "later"]);
  // They ask for something, answer something or say you did it.
  for (const p of ["", "sí", "no", "ok?", "ok, hazlo", "ok pero en azul", "listo", "done", "mañana", "la segunda", "okra", "not yet the red one", "go ahead"])
    expect([p, acknowledges(p)]).toEqual([p, undefined]);
});
