Discovery (Node + SQLite)

Resumo
- Projeto leve para rodar localmente, que permite cadastrar credenciais e alvos (IPs/URLs) e executar verificações via HTTP.
- Usa Node.js + Express no backend e SQLite para armazenamento local.
- A verificação tenta detectar automaticamente o método de autenticação: primeiro verifica se a página responde com 401 e cabeçalho WWW-Authenticate (Basic); se não, tenta identificar um formulário de login e submeter os campos.

Como rodar (ambiente local)
1. Instalar Node.js (recomendado >= 18)
2. Abrir terminal na pasta do projeto
3. Executar:
   npm install
   npm start
4. Abrir no navegador: http://localhost:3000

Arquitetura e explicações (para aprendizado)
- db.js: inicializa um banco SQLite simples (data.db). Tabelas:
  - credentials (username, password)
  - targets (url)
  - checks (histórico de tentativas)

- server.js: API REST mínima para gerenciar credenciais, alvos e executar verificações.
  - Endpoints úteis:
    - GET /api/credentials
    - POST /api/credentials {username, password}
    - GET /api/targets
    - POST /api/targets {url}
    - POST /api/checks/run { targetId, credentialIds? }
    - GET /api/checks

- Lógica de detecção automática:
  - Faz um GET inicial no alvo.
  - Se o servidor responde com 401 e cabeçalho WWW-Authenticate indicando Basic, tenta autenticação HTTP Basic.
  - Caso a página seja HTML e contenha um <form> com input type=password, a aplicação tenta identificar nomes de campo e submeter um POST simulando login.
  - Heurísticas são simples e podem falhar em sites com fluxos JS complexos — é um ponto bom para evoluir.

Avisos importantes
- Só testar alvos em que você tem autorização. Testes de senhas sem permissão são ilegais e antiéticos.
- Este código é didático: para um uso em produção ou testes em larga escala, adicionar controle de taxa (throttling), tratamento de erros robusto, logs, e segurança adicional.

Próximos passos possíveis
- Importar credenciais via CSV
- Agendar verificações periódicas
- Melhorar heurística de detecção (ex.: executar série de tentativas, seguir redirects ou executar JS headless)
- Autenticação do próprio painel e criptografia das senhas salvas (atualmente as senhas ficam em texto no DB)

Se quiser, prossigo com:
- Implementar import CSV e agendamento
- Proteger o painel com autenticação local
- Criptografar senhas no banco

Peça uma das opções acima para eu continuar implementando. Obrigado!