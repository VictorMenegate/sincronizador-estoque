# Sincronizador de Estoque

Calcula quanto cada canal de venda deveria mostrar, publica a diferença e segura o que parece erro, dizendo por quê.

![Mapa de calor: produtos nas linhas, canais nas colunas, a cor mostra a diferença para o esperado](docs/inicio.png)

A loja, os produtos, os canais e os pedidos são fictícios. Não há integração com nenhum marketplace: cada canal é um simulador local, com estoque próprio, falhas e limite de chamadas.

## O que faz

- **Mapa** de produto por canal: quente quando o canal promete mais do que há, frio quando deixa de vender o que existe, com um canto marcado no que está segurado.
- **Conta aberta** de cada anúncio: físico, reservado, segurança, fatia do canal e teto, mais o que aconteceu nos últimos ciclos.
- **Freios**: leitura de estoque velha, queda brusca, muitos zeros no mesmo ciclo e canal pausado. Queda e zeros esperam uma pessoa liberar.
- **Modo por canal**: desligado, simulação (decide e registra, não escreve) ou ativo. Ao ajustar um canal, uma prévia mostra quantos anúncios mudariam ou seriam segurados.
- **Ciclos** manuais ou automáticos, com o resultado e o motivo de cada anúncio. A conferência só lê os canais e aponta divergências.
- **Estoque** com reservas, contagem, movimentos e kits, cujo saldo é o do componente mais escasso.

![Um anúncio segurado por queda brusca, com a conta e o histórico](docs/anuncio.png)

![Divergências com causa e liberação em lote](docs/divergencias.png)

## Como rodar

Precisa de Node 22.18 ou mais novo e pnpm.

```sh
pnpm install
pnpm build
pnpm start      # http://localhost:3000
```

Para desenvolver, `pnpm dev` abre a interface em http://localhost:5173 com a API na porta 3000. O banco é um arquivo SQLite (`app.db`), criado com dados de exemplo na primeira vez.

### Demo no navegador

`pnpm build:demo` gera `dist-demo/`, uma página estática em que a mesma API roda dentro do navegador, sobre SQLite em WebAssembly. Recarregar a página volta aos dados de exemplo.

## Decisões técnicas

**A decisão é separada do envio.** `src/core/decisao.ts` recebe estoque, leitura do canal e relógio, e devolve uma decisão com motivo por anúncio. É a mesma função no ciclo real, na simulação, na prévia dos ajustes e no mapa, que mostra o que o próximo ciclo faria.

**Os freios desconfiam do estoque, não do canal.** A queda é medida a partir do menor valor entre o que o canal mostra e o último que publicamos. Se alguém inflou o anúncio direto no canal, a correção passa; medir só pelo canal faria o freio proteger o número errado. A liberação vale até a quantidade vista na tela, por 24 horas, e é gasta na publicação.

**Segurar também tem custo.** Enquanto uma queda verdadeira espera liberação, o canal continua oferecendo o número antigo e pode vender o que não há. O freio troca esse risco pelo de zerar a loja por uma leitura errada. Por isso os limites são por canal e quedas pequenas nunca são julgadas.

**O envio grava valor absoluto.** Um tempo esgotado não diz se o canal gravou, então a nova tentativa repete o mesmo número sem efeito dobrado, e o ciclo seguinte relê o canal. As tentativas têm espera crescente com sorteio e gastam do mesmo limite de chamadas. Quando o limite aperta, zeros e quedas vão antes das altas. Três anúncios seguidos sem sucesso pausam o canal por 30 minutos.

**Um ciclo por vez, com trava que vence.** A trava fica no banco, é renovada antes de cada chamada e expira em 60 segundos se o processo morrer. Quem a perdeu para de escrever. Resta uma janela: uma chamada já em curso quando a trava vence ainda pode chegar ao canal.

O que ele não resolve:

- Uma venda no canal entre a leitura e a escrita é sobrescrita até o pedido chegar como reserva. Evitar isso depende de escrita condicional na API do canal.
- Fatias que somam mais de 100% oferecem a mesma unidade em mais de um canal, e um kit disputa o saldo com os próprios componentes. É uma escolha de quem configura.
- A fatia arredonda para baixo, então a última unidade some dos canais com fatia menor que 100%.
- As fontes de estoque também são simuladas: ler uma fonte só renova a data do saldo guardado aqui.
- Não há login nem registro de quem liberou.

## Estrutura

```
src/core/     regras puras: saldo e kits, decisão e freios, envio
src/server/   esquema, semente, ciclo, trava, simulador e rotas (Hono + SQLite)
src/web/      telas em React
src/demo/     adaptador de banco para o navegador
tests/        regras e API
```

Um canal real entraria implementando `AdaptadorCanal` (`ler` e `publicar`), em `src/core/envio.ts`, no lugar de `src/server/simulador.ts`.

## Testes

`pnpm check` roda tipos, testes e build. `CHROMIUM=/caminho/do/chromium pnpm captura` refaz as imagens de `docs/` e falha se houver erro no console ou rolagem lateral.

## Licença

MIT
