# Como funciona esconder os jogos

[English](hiding.md)

**Esconder** manda todos os jogos adultos, e todos os que você marcou como privados na Steam, para a coleção **Ocultos** da sua conta. **Mostrar** tira todos de lá, menos os da sua coleção **Ignored**.

| O jogo é | Esconder | Mostrar |
| --- | --- | --- |
| Adulto, pelas marcas da própria Steam | Vai para Ocultos | Volta |
| Privado (**Gerenciar → Marcar como privado** na Steam) | Vai para Ocultos | Volta |
| Adulto ou privado, **e está em Ignored** | Vai para Ocultos | **Fica em Ocultos** |
| Qualquer outro | Nada acontece | Nada acontece |

## Esconder e mostrar

- **Esconder:** o botão de pânico (o olho riscado no topo da Biblioteca), ou **Esconder jogos privados** nas configurações da extensão.
- **Mostrar:** **Ctrl+Shift+A** na Biblioteca ou na Loja, ou desligue a opção.

Neste PC os jogos somem na hora, antes de a Steam atualizar Ocultos. Os adultos também saem da Loja, da lista de desejos e dos avisos de promoção no sino, nos PCs com a extensão. Os privados que você já tem, não.

## Jogos que nunca voltam sozinhos

A Steam não guarda por que um jogo está em Ocultos. Se você ocultou à mão uma demo adulta porque já terminou com ela, a extensão não sabe diferenciá-la de um jogo que ela mesma pôs lá, e Mostrar a traria de volta.

Por isso a escolha fica anotada por você, num lugar que a Steam já salva:

1. Na Steam, crie uma coleção chamada **Ignored**. Maiúsculas não importam.
2. Coloque nela os jogos que devem ficar em Ocultos.

A extensão nunca tira esses jogos de lá. Para ter um de volta, abra **Exibir → Jogos ocultos** na Steam e tire-o de Ocultos você mesmo. Se ele for adulto ou privado, tire também de Ignored, senão o próximo Esconder o mantém lá de novo.

Estar em Ignored não esconde o jogo. Um jogo comum em Ignored só vai para Ocultos se você o ocultar.

## Dois PCs, ou um PC e um portátil

Não há servidor nem nada para conectar. Ocultos, Ignored, as marcas de privado e as de adulto ficam na sua conta da Steam, então cada PC lê a mesma resposta.

- Esconda ou mostre num PC, e os outros com a extensão acompanham em instantes, ou na próxima vez que a Steam abrir neles.
- Aparelhos sem a extensão só enxergam Ocultos. Os jogos saem da Biblioteca deles também, mas não da Loja.
- Um PC reconhece a mudança quando mais da metade desses jogos entra ou sai de Ocultos. Mexer à mão em metade deles ou menos não muda os outros.

Use a mesma versão em todos os PCs. A versão 0.4 tem uma lista própria e não conhece a coleção Ignored.

## Perguntas

**Um jogo adulto não foi para Ocultos.** A Steam não o marca como adulto. Marque-o como privado na Steam: botão direito, **Gerenciar → Marcar como privado**.

**Desmarquei um jogo privado.** Ele sai de Ocultos sozinho enquanto os jogos estão escondidos, a menos que seja adulto ou esteja em Ignored.

**Tirei um jogo de Ocultos à mão e ele voltou para lá.** Enquanto os jogos estão escondidos, todo adulto e todo privado fica em Ocultos. Mostre os jogos, ou desmarque esse.

**"Esconder ao abrir a Steam" vale nos outros aparelhos?** Vale. Ela esconde sempre que a Steam abre naquele PC, mesmo que outro tenha mostrado os jogos.

**Quero desinstalar a extensão.** Mostre os jogos antes. Senão eles ficam em Ocultos, e você os tira pela Steam.

**E os jogos de fora da Steam?** Normalmente não entram. A extensão só cobre o que a Steam marca como adulto ou privado.

## Por que é assim

- **Ocultos é a única coisa que chega a todos os aparelhos.** Um filtro da extensão para no PC em que ela roda.
- **Sem servidor.** Tudo o que é preciso já está na conta da Steam. Uma versão anterior sincronizava com o Save State, e dois serviços com ideias diferentes de privado, arquivado e oculto pediam regras demais.
- **Ignored em vez de uma lista nossa.** Uma lista num PC falta no outro e pode se perder. Uma coleção sincroniza, e você a vê e edita na Steam.

Para o código, leia [Architecture](architecture.md#hidden-collection) (em inglês).
