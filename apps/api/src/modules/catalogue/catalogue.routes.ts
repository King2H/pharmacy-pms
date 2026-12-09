import { Router } from 'express';
import type { Queryable } from '../../db/tx.js';
import { authorize } from '../../middleware/authorize.js';
import type { Guard } from '../../middleware/guard.js';
import { validate } from '../../middleware/validate.js';
import { createGenericSchemas, genericsController, updateGenericSchemas } from './generics.controller.js';
import {
  createProductSchemas,
  getProductSchemas,
  listProductsSchemas,
  productsController,
  updateProductSchemas,
} from './products.controller.js';

/** Generics and products: every signed-in user reads them; changing them needs catalog.manage. */
export function catalogueRoutes(db: Queryable, guard: Guard): Router {
  const generics = genericsController(db);
  const products = productsController(db);
  const manage = authorize('catalog.manage');
  return Router()
    .get('/generics', guard(), generics.list)
    .post('/generics', guard(), manage, validate(createGenericSchemas), generics.create)
    .patch('/generics/:id', guard(), manage, validate(updateGenericSchemas), generics.update)
    .get('/products', guard(), validate(listProductsSchemas), products.list)
    .get('/products/:id', guard(), validate(getProductSchemas), products.get)
    .post('/products', guard(), manage, validate(createProductSchemas), products.create)
    .patch('/products/:id', guard(), manage, validate(updateProductSchemas), products.update);
}
