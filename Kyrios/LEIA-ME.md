# Kyrios • estoque privado em homologação

O Worker desta pasta é um módulo único. Em um D1 novo, aplique schema.sql e depois migration.sql. No banco kyrios-loja-teste as tabelas básicas já existiam. O D1 deve estar vinculado como DB. O agendamento roda a cada minuto. O gateway é a função pix separada no Supabase. Rode node test.mjs com Node 24 para testar localmente em memória.

## Configuração na Cloudflare

Cadastre como Secret no Worker, preservando BOT (ou bot) e BRIDGE já existentes.

- ADMIN_PASSWORD — senha exclusiva, entre 12 e 128 caracteres. Use um gerenciador de senhas. Ela fica visível ao digitar no formulário privado do Discord. Não reutilize senhas de outros serviços. O bot não grava essa senha no D1.
- STOCK_KEY — gere pelo menos 32 bytes aleatórios (64 caracteres hexadecimais). Para gerar no seu computador com Node, execute o comando abaixo. Mantenha uma cópia segura no seu gerenciador de senhas. Perder a chave impede novas leituras, inclusive de compras anteriores. A chave não pode ser trocada sem migrar os registros.

```
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Mantenha MODE=teste e LOCAL_CHECK=sim apenas em homologação. O código desta versão bloqueia a criação de Pix fora de teste. Nunca coloque itens reais nesse ambiente.

## Uso

Abra /admin com a permissão Administrador. A sessão é individual, dura dez minutos e termina pelo botão Sair. Cinco erros bloqueiam novos testes até o fim da janela de dez minutos. Trocar a senha não encerra imediatamente sessões já abertas. Use Sair.

Use Colar estoque para colar até 4.000 caracteres e clique em Enviar para salvar. Também pode usar Cadastrar unidade ou Importar TXT. Anexe estoque-blocos.txt e deixe a sigla vazia. A primeira linha é o país com sigla entre parênteses. Depois use três linhas, uma por link, com os títulos do modelo. Uma linha vazia separa produtos. O ID é automático. Use UTF-8, até 500 blocos e 900 KB. Para outros países use um arquivo por sigla. Até 25 países com unidades disponíveis. No formato alternativo estoque-LV.txt, preencha a sigla e use uma linha por item. Cada linha segue a ordem ID|URL celular e PC|URL TV|URL direta. ID exclusivo de até 60 letras, números, pontos, traços ou sublinhados. URLs HTTPS de até 550 caracteres cada. A barra vertical separa campos. IDs e links diretos repetidos impedem o lote inteiro. Ver estoque exibe números e IDs em páginas de 20. Não use dados pessoais no ID.

O painel não armazena os links no dispositivo. O arquivo original continua onde você o criou. O Discord recebe os anexos e as mensagens privadas. O D1 guarda país, referência, pedido e metadados, incluindo um hash do link direto. Os três links são criptografados juntos com AES-GCM e um vetor aleatório por unidade. Administradores do Worker podem mudar o código, então limite permissões de infraestrutura. Use só vouchers ou links com distribuição autorizada. Sem credenciais, cookies ou links de sessão.

## Contrato para o verificador futuro

Edite check() em worker.mjs ou configure CHECK_URL HTTPS e CHECK_KEY como segredo. O bot reserva uma unidade antes de criar o Pix. Só chama check() após consultar a Efí e confirmar txid, valor, identificador e situação do pagamento. O servidor recebe POST autenticado com Bearer CHECK_KEY e JSON com order, item, label e country. Cadastre o ID label também no emissor autorizado. As URLs e credenciais dos clientes não são enviadas ao verificador. Atenda em até cinco segundos e mantenha a consulta idempotente por order e item.

- {"progress":35} mantém o pedido em análise.
- {"ok":true,"progress":100} aprova a entrega.
- {"rejected":true} bloqueia e encaminha à revisão manual. Não há reembolso automático.
- Erros de rede mantêm o pedido pendente para nova tentativa.

Sem verificador, apenas três links fictícios de https://example.org/ podem passar pela simulação local. Outros ficam em análise. A entrega privada contém links e uma ação que mostra o texto completo para copiar manualmente. /pedidos recupera as últimas 25 compras. Antes de produção, concluir a integração do emissor, testar estornos e conciliação e usar um banco separado.

## Substituir o estoque

Use /admin → Limpar estoque. Selecione um país ou todos os disponíveis. Confirme digitando exatamente a frase exibida, incluindo a quantidade. Fechar o formulário cancela. Um lote alterado exige nova confirmação. A ação remove dados do estoque livre e libera suas referências para reimportação. Itens reservados ou vinculados a compras, inclusive em análise, ficam protegidos. Mantenha uma cópia privada do seu material se quiser recuperá-lo. Depois use Colar estoque ou Importar TXT e Atualizar.

## Versão 5 • texto livre

Abra um novo /admin. Colar texto aceita até 4.000 caracteres por envio. Uma linha em branco separa dois produtos e preserva frases com espaços. Opcionalmente preencha o campo separador com E para cada espaço ou L para cada linha. Para um produto com várias palavras, use B ou deixe vazio. Cada produto pode ter até 1.800 caracteres. As opções funcionam também com Importar TXT. Sem sigla, o texto fica na categoria Geral. A mesma unidade repetida é bloqueada. Não envie senhas, credenciais ou links de sessão.

O botão Publicar aqui responde com a vitrine pública no canal do painel. O painel permanece privado. Colar estoque continua aceitando os blocos de links. Sem integração de validação, o texto livre fica em análise após o pagamento. Somente os blocos fictícios com os três links de example.org podem ser aprovados pelo teste local.
