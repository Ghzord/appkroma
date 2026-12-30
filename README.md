# Kroma — Calculadora de impressão 3D

## Executar localmente

Com o Node.js 24 instalado, abra o terminal na pasta do projeto e execute:

```powershell
node server.js
```

Abra [Kroma no navegador](http://127.0.0.1:3000), selecione **Entrar** e depois **Criar conta**. O servidor cria o banco SQLite em `data/kroma.sqlite` no primeiro início. Por padrão, o site fica disponível neste computador. As taxas por canal são lembradas no navegador, separadas por conta.

A calculadora também pode ser usada sem conta. Os cálculos feitos nessa condição ficam no histórico local. Para trazer registros antigos, abra o endereço original (inclusive `dist/index.html` se usava o arquivo diretamente), selecione **Histórico** e **Exportar histórico local**. Entre na conta na versão com servidor e selecione **Importar arquivo de histórico**. Para registros locais do mesmo endereço, use **Importar do navegador**.

Informe peso, tempo, mão de obra e custos adicionais para uma peça. A reserva para falhas incide apenas sobre filamento, energia e hora de máquina. Mão de obra e demais custos adicionais entram depois da reserva. O preço base é o custo unitário dividido por 1 menos a margem. Para preservar a margem sobre o valor recebido, o preço sugerido é o preço base mais a taxa fixa por unidade, dividido por 1 menos a taxa percentual de venda. Os dois preços são arredondados para cima em centavos.

A aba Taxas reúne tabelas de referência para Shopee, Mercado Livre e TikTok Shop. Confira os valores do seu anúncio e digite a comissão e a tarifa por peça na calculadora. A consulta não preenche campos. Os orçamentos salvos mantêm as taxas usadas.

O histórico permite buscar, filtrar, editar e duplicar. Editar substitui o registro anterior; use duplicar para conservar uma cópia.

Informe a **Quantidade de peças** para ver os custos, o tempo, as taxas e o lucro do pedido inteiro. O preço editável continua sendo por peça. Nos custos adicionais, escolha **Por peça** para multiplicar pela quantidade ou **Por pedido** para cobrar uma única vez.

Na tela **Filamentos**, cadastre cada rolo com nome, material (PLA ou PETG), cor RGB e peso atual em gramas. Use o lápis para editar o peso e a lixeira para excluir um rolo. O estoque é salvo na conta quando você está conectado, ou neste navegador quando usa o site sem login.

Em **Administração**, selecione o mês e cadastre suas vendas e despesas. Cada venda registra quantidade, preço e custo por peça. O painel calcula o faturamento, o custo das peças, as despesas, o saldo e a margem, e compara o faturamento com a meta do mês. Sem login, os lançamentos ficam neste navegador.

## Orçamentos e pastas

Em **Salvar orçamento**, os dados do cliente e a pasta são opcionais. Acesse **Ver meus orçamentos** na calculadora ou **Meus orçamentos** no menu. A aba **Histórico** mostra os mesmos cálculos em lista. Editar ou excluir um registro afeta as duas telas. Use **Abrir** e depois **Atualizar orçamento** para alterar os dados ou mover a peça de pasta. O botão **PDF** abre a impressão do navegador. Escolha **Salvar como PDF** como destino. Os dados do cliente e as observações aparecem no documento e na exportação do histórico.

Para guardar pastas vazias na conta Supabase, execute a migração `supabase/migrations/20261221000600_kroma_quote_folders.sql` no SQL Editor. Os orçamentos antigos ficam em **Sem pasta**. Sem login, os dados ficam no navegador atual.

## Configuração da calculadora

Abra **Configurar meus custos**, escolha a cidade e a impressora, informe o custo de manutenção e depreciação por hora e adicione os materiais em R$/kg. Escolha o material padrão e clique em **Salvar configuração**. Com login, as preferências ficam na conta. Sem login, elas permanecem no navegador até a limpeza dos dados locais. No Supabase, execute a migração `supabase/migrations/20261221000500_kroma_cost_profiles.sql`. Para levar uma configuração local já existente para a conta, abra o painel e salve uma vez. A seleção de material e os valores efetivamente usados também acompanham os cálculos salvos no Histórico.

O consumo estimado é a potência média em watts dividida por 1.000 e multiplicada pelas horas do lote. Esse consumo em kWh é multiplicado pela tarifa. A energia é somada antes da reserva de falhas. As potências são estimativas editáveis que variam com material, temperatura e máquina.

A busca local usa [municípios do IBGE](https://servicodados.ibge.gov.br/api/v1/localidades/municipios?view=nivelado) e [tarifas de aplicação da ANEEL](https://dadosabertos.aneel.gov.br/dataset/tarifas-distribuidoras-energia-eletrica) de 21/12/2026. O arquivo dist/energy-data.js contém as tarifas convencionais B1 residenciais, sem descontos, impostos e bandeiras, calculadas pela soma de TUSD e TE em R$/MWh dividida por 1.000. A cidade identifica a UF. A média simples das distribuidoras listadas para essa UF é uma referência, sem atualização em tempo real. Para maior precisão, escolha sua distribuidora ou informe o preço por kWh da conta.

## Disponibilizar em outros dispositivos

Hospede o servidor atrás de HTTPS e configure `KROMA_SECURE_COOKIE=1`. Por padrão, o processo escuta em `127.0.0.1:3000`. Use `HOST` e `PORT` para ajustar a escuta à hospedagem e mantenha `KROMA_DB` apontando para um volume persistente e privado, com backup.

## Usar o Supabase

Para **Esqueci a senha**, em **Authentication → URL Configuration**, configure a **Site URL** com o endereço público do app e inclua em **Redirect URLs** a URL exata de cada ambiente, com o caminho e sem o trecho iniciado por `#` (por exemplo, `http://127.0.0.1:3000/`). Mantenha `{{ .ConfirmationURL }}` no link do modelo de recuperação de senha. Configure o envio SMTP para os usuários em produção.

Teste com uma conta de teste que tenha um orçamento salvo. Solicite o link em **Entrar → Esqueci a senha**, abra o e-mail, defina a nova senha e entre novamente. Confira se o orçamento continua disponível. A recuperação por e-mail atende às contas do Supabase. O servidor local sem Supabase não envia esses links.

1. No SQL Editor do projeto, execute `supabase/migrations/20261203000100_kroma_calculations.sql`. A tabela usa Row Level Security para que cada conta só possa consultar e alterar seus próprios cálculos.
2. Copie `.env.example` para `.env` e preencha a URL e a chave **Publishable** do projeto. Uma chave legada `anon` também funciona. A chave vai para o navegador, portanto não use `service_role` nem uma chave secreta.
3. No Supabase, acesse **Authentication → Sign In / Providers → Email**. Mantenha o provedor de e-mail ativo, desative **Confirm email** e salve. Com isso, o cadastro já abre uma sessão e leva ao histórico.
4. Reinicie com `node server.js`. Ao selecionar **Salvar cálculo**, o registro é guardado no Supabase e pode ser acessado ao entrar novamente na mesma conta.

Para habilitar o estoque por conta, execute `supabase/migrations/20261204000100_kroma_filaments.sql` e depois `supabase/migrations/20261204000200_kroma_filaments_delete.sql` no SQL Editor. As políticas permitem consultar, cadastrar, atualizar o peso e excluir rolos da própria conta.

Para guardar os lançamentos e metas da Administração na conta, execute também `supabase/migrations/20261204000300_kroma_administration.sql` no SQL Editor. Cada conta só acessa seus próprios registros.

Depois da migração de Administração, execute `supabase/migrations/20261221000200_kroma_inventory.sql` no SQL Editor antes de publicar a atualização. Ela cria a tabela de estoque e associa os materiais às vendas existentes, que começam sem consumo registrado.

Em **Estoque**, cadastre os materiais por unidade. O filtro de saldo baixo mostra de uma a cinco unidades. Em **Administração → Nova venda**, selecione cada material e informe o total consumido na venda inteira. Ao editar a venda, apenas a diferença é movimentada. Excluir a venda devolve os materiais ao estoque. O custo por peça continua sendo informado à parte. Sem login, as fotos, os saldos e os lançamentos ocupam o armazenamento local do navegador.

Para salvar a situação dos rolos no estoque da conta, execute `supabase/migrations/20261204000400_kroma_filament_status.sql` no SQL Editor. Os rolos já cadastrados passam a aparecer como **Em uso** e podem ser editados na tela de Filamentos.

Para salvar os insumos da aba **Custos** na conta, execute `supabase/migrations/20261204000500_kroma_cost_catalog.sql` no SQL Editor. Na calculadora, selecione um insumo em **Custos adicionais** e informe quantas unidades usa por peça.

Contas do SQLite precisam de um novo cadastro no Supabase. Para levar os cálculos, exporte o histórico da conta no modo SQLite antes de mudar a configuração, depois entre na conta nova e importe o arquivo pelo Histórico. O arquivo SQLite pode ser mantido como backup.

 
## Acompanhar pedidos

Na aba **Pedidos**, cadastre cada venda e use **Editar** para mudar a etapa de produção ou entrega e marcar o pagamento. O **Histórico do pedido** registra quando cada etapa ou situação de pagamento foi alterada.

Para salvar pedidos na conta Supabase, execute `supabase/migrations/20261204000700_kroma_orders.sql` no SQL Editor antes de publicar a versão que inclui a aba. Sem login, os pedidos ficam neste navegador.

## Adicionar uma tela

Em `dist/index.html`, crie uma seção com `id` único, `data-page-title` e `hidden`. Inclua no menu um link com a classe `nav` e o `href` apontando para o ID da seção, como `#guia`. A navegação reconhece a nova tela automaticamente.


