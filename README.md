# Paint

Uma versão moderna do MS Paint que roda **inteiramente no navegador**. Não precisa instalar nada e nenhuma imagem sai do seu computador.

**Abrir:** https://welyngton.github.io/jspaint/

## Recursos

- **Ferramentas:** lápis, pincéis (pincel, caligrafia, spray, marca-texto e giz de cera), borracha, balde de tinta, seletor de cores, texto, lupa e mão para mover a tela.
- **Formas:** linha, curva, retângulo, retângulo arredondado, elipse, polígono, triângulos, losango, pentágono, hexágono, setas, estrelas, coração, balão de fala e raio, com contorno sólido ou tracejado e preenchimento.
- **Seleção** retangular ou livre: mover, redimensionar pelas alças, recortar, copiar, colar, excluir, cortar a imagem e seleção transparente.
- **Imagem:** girar, espelhar, redimensionar e inclinar, alterar o tamanho da tela (inclusive arrastando as alças), inverter cores e escala de cinza.
- **Cores:** paleta com 28 cores, Cor 1 e Cor 2 (botão esquerdo e direito), cores personalizadas guardadas no navegador.
- **Arquivos:** abrir e salvar PNG, JPEG e WebP, arrastar e soltar imagens, colar da área de transferência e imprimir.
- **Zoom** de 10% a 3200% (Ctrl + roda do mouse ou pinça no celular), linhas de grade, tema claro e escuro.
- **Desfazer e refazer**, salvamento automático no navegador e funcionamento offline (PWA instalável).
- Funciona com mouse, caneta e toque. Com dois dedos você move e dá zoom na tela.

Pressione `?` dentro do app para ver todos os atalhos de teclado.

## Como rodar localmente

É HTML, CSS e JavaScript puros (módulos ES), sem etapa de build:

```sh
python3 -m http.server 8000
# depois abra http://localhost:8000
```

## Estrutura

- `index.html`, `app/` – o Paint moderno
- `sw.js`, `manifest.webmanifest` – suporte offline e instalação
- `classic/` – o JS Paint clássico original, preservado

## Créditos

Baseado no [JS Paint](https://github.com/1j01/jspaint) de Isaiah Odhner (licença MIT). A versão clássica continua disponível em [`/classic`](https://welyngton.github.io/jspaint/classic/).
