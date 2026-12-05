## Code Best Practices

- Always use descriptible variables names

## Deploy / push

- Nunca ejecutes `git push` ni acciones que disparen un deploy (`gh pr create`/`merge`, `netlify deploy`, `vercel deploy`) sin que el usuario lo indique explícitamente en ese momento. Editar archivos y hacer commit local está permitido; el push queda en pausa hasta confirmación explícita. Razón: cada push dispara un build de Netlify que consume créditos.