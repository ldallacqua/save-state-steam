# Como esconder jogos funciona

[English](hiding.md)

Vale para quem conectou uma conta do Save State. Sem conta, veja [Sem o Save State](#sem-o-save-state).

## Em uma olhada

**Privado é "não quero que vejam". Arquivado é "não quero mais isto na minha biblioteca".**

| | Privado ou adulto | Arquivado |
| --- | --- | --- |
| Some da Biblioteca | Só enquanto você esconde | Sempre |
| Botão de pânico e Ctrl+Shift+A | Escondem e mostram | Não mudam nada |
| Fica em **Ocultos** na Steam | Só enquanto você esconde, e só com **Esconder em outros aparelhos** ligado | Sempre |
| Como volta | Mostrando os jogos | Tirando do arquivo no Save State |

Um jogo que é as duas coisas segue a regra do arquivado: fica sempre em Ocultos.

## Por que este jogo está em Ocultos?

Pare no primeiro "sim".

| | O jogo… | Então | Sai de lá quando você… |
| --- | --- | --- | --- |
| 1 | está arquivado no Save State? | É por isso | o tira do arquivo no Save State |
| 2 | é adulto ou privado, os jogos estão escondidos agora e **Esconder em outros aparelhos** está ligado? | O plugin colocou | mostra os jogos |
| 3 | não é nenhum dos dois? | Você ocultou à mão | o tira de Ocultos na Steam |

## O que você faz e o que acontece

O que acontece de um lado acontece do outro.

| Você faz isto | Na Steam | No Save State |
| --- | --- | --- |
| Aperta o botão de pânico, ou liga **Esconder jogos privados** em qualquer lado | Os privados e adultos somem | Somem também, em todo lugar em que você entrou |
| Aperta Ctrl+Shift+A, ou desliga a opção em qualquer lado | Voltam. Os arquivados, não | Voltam também |
| Marca um jogo como privado na Steam | Some enquanto você esconde | Fica privado: os outros deixam de vê-lo |
| Desmarca esse jogo na Steam | Volta, se não for adulto | Fica público, se foi a Steam que o tornou privado |
| Torna um jogo privado no Save State | Some enquanto você esconde | Fica privado, e só o Save State o torna público |
| Torna um jogo público no Save State | Deixa de ser escondido | Fica público |
| Arquiva um jogo no Save State | Vai para Ocultos | Fica arquivado |
| Tira um jogo do arquivo no Save State | Sai de Ocultos | Volta para a biblioteca |
| Usa **Ocultar este jogo** na Steam | Vai para Ocultos | Fica arquivado |
| Tira de Ocultos, na Steam, um jogo arquivado | Volta para Ocultos sozinho | Continua arquivado |

O plugin olha o que mudou no Save State no máximo uma vez por minuto, com a Steam à vista. **Sincronizar agora** faz na hora. Mostrar pela Steam aparece no site na próxima visita.

## Casos que confundem

- **Um jogo adulto que você esconde fica privado no Save State.** Esconder é dizer que não quer que vejam, e isso inclui quem visita a sua página.
- **Um adulto pode ficar à vista.** Se esconder o deixou privado e você o tornou público no Save State, ele deixa de ser escondido na Steam também.
- **Uma demo, ou um jogo que não está no Save State, é escondido do mesmo jeito.** O plugin guarda a anotação e, se um dia você adicionar o jogo, ele já entra privado ou arquivado.
- **Um adulto ou privado que você oculta à mão antes de conectar não é arquivado.** Ele fica privado, porque o motivo mais provável é esse. Depois de conectar, usar **Ocultar este jogo** nesse PC arquiva qualquer jogo que esteja no Save State.
- **Um PC sem internet não mostra o que você escondeu depois.** Se ele mandar "mostrar" atrasado, vale o "esconder" mais novo, e a opção avisa.
- **Esconder ao abrir a Steam vale só naquele PC.** Não muda a conta nem coloca nada em Ocultos.
- **Na Loja, só os adultos somem.** Os privados e os arquivados são assunto da sua biblioteca.
- **Nenhuma tela diz que há jogos escondidos.** Só a opção, nas configurações, explica o que ela faz.

## Por que fizemos assim

| Decisão | Motivo |
| --- | --- |
| Arquivado vai para Ocultos | A Steam não tem "arquivar". Ocultos é o único jeito de tirar um jogo da Biblioteca em todos os aparelhos. |
| Só o Save State desarquiva | Se mostrar os jogos, ou um clique na Steam, os tirasse de Ocultos, os arquivados voltariam sem você pedir. |
| Esconder e mostrar valem em todo lugar | Um estado por aparelho deixava a dúvida: "escondi onde?". Agora há uma resposta só. |
| Entre um "mostrar" atrasado e um "esconder" novo, vale esconder | Mostrar por engano o que alguém escondeu é o pior erro possível aqui. |
| A Steam só torna público o que ela tornou privado | O que você tornou privado no Save State foi uma escolha sua lá. |
| Nada na tela conta que há jogos escondidos | Quem usa o seu PC não deve nem saber que existe algo para procurar. |
| Tudo fica anotado na conta | É como sabemos o que trazer de volta. |

## O que fica anotado

| Anotação | Para quê |
| --- | --- |
| Se os jogos estão escondidos, e quando foram escondidos pela última vez | Um estado só para todos os lugares |
| Se foi você ou a Steam que tornou cada jogo privado | Desmarcar na Steam só desfaz o que ela fez |
| O que o plugin colocou em Ocultos, e se foi por ser privado ou arquivado | Mostrar os jogos tira os privados e deixa os arquivados. Qualquer PC conectado tira o que outro colocou |

O que você ocultou à mão nunca entra na lista do que o plugin colocou por ser privado. Por isso, mostrar os jogos não mexe nele.

## Sem o Save State

O botão de pânico, o atalho e as opções funcionam do mesmo jeito, só naquele PC. Não existe "arquivado": o que você oculta à mão na Steam continua oculto, e o plugin não mexe. Com **Esconder em outros aparelhos** ligado, só o PC que colocou um jogo em Ocultos o tira de lá.

Como isso é feito no código: [Architecture](architecture.md#hide-on-other-devices).
