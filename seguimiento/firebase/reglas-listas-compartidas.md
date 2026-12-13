# Reglas de Firebase — listas de compras compartidas

Hay que **agregar** este bloque a las reglas de Firestore que ya tienen
(Firebase Console → Firestore Database → Reglas). **No reemplazar** todo el archivo:
pégalo dentro de `match /databases/{database}/documents { ... }`, junto a los otros `match`,
y pulsa **Publicar**.

```
    // Listas de compras compartidas por enlace (página compras.html)
    match /listasCompartidas/{codigo} {
      // Cualquiera con el enlace puede abrir SOLO esa lista (el código es secreto).
      // No se puede listar la colección sin iniciar sesión.
      allow get: if true;

      // El CRM (con sesión iniciada) busca, crea, edita y cierra listas.
      allow list, create, update, delete: if request.auth != null;

      // Quien solo tiene el enlace puede únicamente marcar o desmarcar casillas,
      // y solo mientras la lista esté activa. No puede cambiar textos, cantidades ni cerrarla.
      allow update: if resource.data.activa == true
        && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['marcas', 'actualizadoEn'])
        && request.resource.data.marcas is map
        && request.resource.data.marcas.size() <= 150;
    }
```

Si tus reglas actuales no usan `request.auth != null` para el equipo (por ejemplo usan una función
como `esEquipo()`), reemplaza esa condición por la misma que usan en `leads`.
