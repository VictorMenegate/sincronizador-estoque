import type { Divergencia } from '../server/rotas/mapa.ts'
import { useVivo } from './comum.tsx'
import { ir, useRota } from './kit/rota.ts'
import { Casca, Vazio } from './kit/ui.tsx'
import { Canais } from './telas/Canais.tsx'
import { DetalheDaCelula } from './telas/Celula.tsx'
import { Ciclo, Ciclos } from './telas/Ciclos.tsx'
import { Divergencias } from './telas/Divergencias.tsx'
import { Estoque } from './telas/Estoque.tsx'
import { Mapa } from './telas/Mapa.tsx'

function Tela() {
  const { caminho, busca } = useRota()
  const celula = /^(\d+)-(\d+)$/.exec(busca.get('celula') ?? '')
  return <><Pagina />{celula && <DetalheDaCelula canal={Number(celula[1])} produto={Number(celula[2])} aoFechar={() => ir(caminho)} />}</>
}
function Pagina() {
  const { partes } = useRota()
  switch (partes[0]) {
    case undefined: return <Mapa />
    case 'divergencias': return <Divergencias />
    case 'ciclos': return partes[1] ? <Ciclo id={partes[1]} /> : <Ciclos />
    case 'estoque': return <Estoque />
    case 'canais': return <Canais />
    default: return <><h1>Página não encontrada</h1><Vazio><a href="#/">Voltar ao mapa</a></Vazio></>
  }
}
export function App() {
  const d = useVivo<Divergencia[]>('/api/divergencias')
  return (
    <Casca nome="Sincronizador" itens={[
      { para: '/', rotulo: 'Mapa' }, { para: '/divergencias', rotulo: 'Divergências', conta: d.dados?.length },
      { para: '/ciclos', rotulo: 'Ciclos' }, { para: '/estoque', rotulo: 'Estoque' }, { para: '/canais', rotulo: 'Canais' },
    ]} rodape="Dados e canais fictícios"><Tela /></Casca>
  )
}
