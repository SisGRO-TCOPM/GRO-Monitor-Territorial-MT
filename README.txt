GRO MONITOR TERRITORIAL DENISE
================================

ARQUIVOS
- index.html: tela principal
- style.css: aparência e adaptação para celular
- app.js: GPS, verificação territorial, alertas e exportação KML
- sw.js: cache dos arquivos para uso offline
- manifest.webmanifest: instalação como PWA
- icon.svg: ícone

FONTE DO LIMITE
INTERMAT-MT - serviço cartográfico:
https://intergeo.intermat.mt.gov.br/server/rest/services/INTERMAT_CARTOGRAFIA/LIM_LIMITE_POLITICO_ADMINISTRATIVO_A/MapServer/0

Consulta do município:
Código IBGE 5103452 - DENISE/MT
Campo consultado: mn_cod
Base de limite municipal identificada como publicada em julho de 2021.
O aplicativo baixa o polígono na primeira execução com internet e salva no IndexedDB do aparelho.
Depois disso, a verificação GPS pode funcionar sem internet.

COMO PUBLICAR
1. Extraia todos os arquivos.
2. Crie um repositório no GitHub (por exemplo: gro-monitor-denise).
3. Envie os arquivos para a raiz do repositório.
4. Em Settings > Pages, habilite publicação pela branch principal (main), pasta /(root).
5. Aguarde a URL HTTPS do GitHub Pages.
6. Abra a URL no Android usando Chrome, permita localização e aguarde o limite ser carregado.
7. No menu do Chrome, escolha "Instalar app" ou "Adicionar à tela inicial".
8. Faça um teste com internet antes de sair para área sem sinal.
9. Desative o Wi-Fi/dados e confirme que o polígono continua visível e que o GPS consegue atualizar.

LIMITAÇÕES IMPORTANTES
- A geolocalização do navegador exige HTTPS ou localhost.
- O polígono fica salvo localmente após o primeiro carregamento.
- O mapa de ruas OpenStreetMap depende de conexão; o limite e a posição continuam sendo verificados offline.
- O Android pode suspender a execução do navegador com a tela bloqueada. Para uso contínuo em segundo plano, será necessário avaliar um app Android nativo com serviço de localização em primeiro plano.
- A precisão do GPS varia conforme aparelho, céu aberto, relevo e cobertura. O sistema ignora leituras com precisão pior que 100 m para reduzir falsos alertas.
- O limite cartográfico não deve ser usado como única referência em decisão operacional ou jurídica sem conferência da base oficial vigente.
- Alertas sonoros/vibração dependem das permissões, volume e suporte do aparelho. O som é acionado após interação do usuário com o botão de início.

ATRIBUIÇÃO
Fonte cartográfica: INTERMAT - Instituto de Terras de Mato Grosso.
Projeto: GRO Monitor Territorial Denise.


VERSAO 3: inclui consultas alternativas às camadas oficiais do INTERMAT (FeatureServer e MapServer), validação para impedir carregar outra cidade por engano e exportação KML compatível com Polygon/MultiPolygon. Após carregar uma vez com internet, o limite fica salvo no aparelho para uso offline.
