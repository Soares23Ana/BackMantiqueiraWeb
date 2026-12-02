// Chave do limite de login por identificador: o CNPJ ou e-mail informado, normalizado, exista ele ou não.
// Minúsculas; sem "@" (CNPJ), só letras e números (a pontuação não cria chaves diferentes para o mesmo CNPJ).
// Só lê o campo "identificador" do corpo. Sem identificador legível, quem chama usa o IP.
function identificadorDoLogin(req) {
    const valor = req.body && typeof req.body.identificador === 'string' ? req.body.identificador : '';
    const minusculo = valor.trim().toLowerCase().slice(0, 100);
    return minusculo.includes('@') ? minusculo : minusculo.replace(/[^a-z0-9]/g, '');
}

module.exports = { identificadorDoLogin };
